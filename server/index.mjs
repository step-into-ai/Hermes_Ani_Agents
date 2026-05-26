import express from 'express';
import cors from 'cors';
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

function loadDotEnv() {
  const envFile = path.join(projectRoot, '.env');
  if (!fssync.existsSync(envFile)) return;
  const lines = fssync.readFileSync(envFile, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if (!key || process.env[key] !== undefined) continue;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadDotEnv();

function env(name, legacyName, fallback = '') {
  return process.env[name] ?? (legacyName ? process.env[legacyName] : undefined) ?? fallback;
}

const PORT = Number(env('HERMES_ANI_API_PORT', 'HERMES_ROOM_API_PORT', 5733));
const HOST = env('HERMES_ANI_API_HOST', 'HERMES_ROOM_API_HOST', '127.0.0.1');
const CORS_ORIGIN = env('HERMES_ANI_CORS_ORIGIN', 'HERMES_ROOM_CORS_ORIGIN', '');
const RECENT_ACTIVE_MS = Number(env('HERMES_ANI_ACTIVE_MS', 'HERMES_ROOM_ACTIVE_MS', 8_000));
const GATEWAY_BUSY_MS = Number(env('HERMES_ANI_GATEWAY_BUSY_MS', 'HERMES_ROOM_GATEWAY_BUSY_MS', 2 * 60 * 60 * 1000));
const STATUS_POLL_MS = Number(env('HERMES_ANI_STATUS_POLL_MS', 'HERMES_ROOM_STATUS_POLL_MS', 1_000));
const WAITING_MS = Number(env('HERMES_ANI_WAITING_MS', 'HERMES_ROOM_WAITING_MS', 10 * 60 * 1000));
const OPENCLAW_HOME = process.env.OPENCLAW_HOME || path.join(os.homedir(), '.openclaw');
const accountHome = os.userInfo().homedir || os.homedir();
const configuredPrivateAssetRoot = env('HERMES_ANI_PRIVATE_ASSETS_ROOT', 'HERMES_ROOM_PRIVATE_ASSETS_ROOT');
const privateAssetRoots = [
  expandHome(configuredPrivateAssetRoot),
  path.join(accountHome, '.hermes', 'private-assets', 'hermes-ani-agents', 'public', 'assets'),
  path.join(accountHome, '.hermes', 'private-assets', 'hermes-room', 'public', 'assets'),
  path.join(projectRoot, 'public', 'assets'),
].filter(Boolean);
const allowedPrivateAssetExts = new Set(['.gif', '.json', '.mp4', '.png', '.webm', '.webp']);

const app = express();
if (CORS_ORIGIN) {
  app.use(cors({ origin: CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean) }));
}
app.use(express.json());

const eventClients = new Set();
const watchedDirs = new Map();
const watchedLogs = new Map();
const pendingBroadcasts = new Map();
let statusPollTimer = null;
let lastStatusSignature = '';

function sendEvent(res, event, payload) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function broadcast(event, payload) {
  for (const res of eventClients) {
    sendEvent(res, event, payload);
  }
}

function debounceBroadcast(key, payload) {
  clearTimeout(pendingBroadcasts.get(key));
  pendingBroadcasts.set(key, setTimeout(() => {
    pendingBroadcasts.delete(key);
    broadcast('sessions_changed', payload);
  }, 180));
}

function uniq(items) {
  return [...new Set(items.filter(Boolean))];
}

function parseList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function expandHome(p) {
  if (!p) return p;
  return p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p;
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function safeReadJson(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function parseGatewayLogTimestamp(line) {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}),(\d{3})/.exec(line || '');
  if (!match) return 0;
  return new Date(`${match[1]}T${match[2]}.${match[3]}`).getTime();
}

async function readGatewayRunState(profile) {
  if (profile.source && profile.source !== 'hermes') {
    return { inFlight: false, status: 'idle', latestInboundAt: null, latestResponseAt: null };
  }
  const logFile = path.join(profile.root, 'logs', 'gateway.log');
  try {
    const stat = await fs.stat(logFile);
    const size = Math.min(stat.size, 220_000);
    const handle = await fs.open(logFile, 'r');
    try {
      const buffer = Buffer.alloc(size);
      await handle.read(buffer, 0, size, stat.size - size);
      const lines = buffer.toString('utf8').split('\n');
      let latestInbound = null;
      let latestResponse = null;
      for (const line of lines) {
        const ts = parseGatewayLogTimestamp(line);
        if (!ts) continue;
        if (line.includes('gateway.run: inbound message:')) latestInbound = { ts, line };
        if (line.includes('gateway.run: response ready:')) latestResponse = { ts, line };
      }
      const inFlight = Boolean(
        latestInbound &&
        (!latestResponse || latestInbound.ts > latestResponse.ts) &&
        Date.now() - latestInbound.ts < GATEWAY_BUSY_MS
      );
      return {
        inFlight,
        status: inFlight ? 'active' : 'idle',
        latestInboundAt: latestInbound ? new Date(latestInbound.ts).toISOString() : null,
        latestResponseAt: latestResponse ? new Date(latestResponse.ts).toISOString() : null,
      };
    } finally {
      await handle.close();
    }
  } catch {
    return { inFlight: false, status: 'idle', latestInboundAt: null, latestResponseAt: null };
  }
}

async function readOpenClawRunState(profile) {
  if (profile.source !== 'openclaw') {
    return { inFlight: false, status: 'idle', latestInboundAt: null, latestResponseAt: null };
  }
  const sessionsIndex = await safeReadJson(path.join(profile.root, 'sessions', 'sessions.json'), {});
  const records = Object.values(sessionsIndex || {}).filter((entry) => entry && typeof entry === 'object');
  const newest = records
    .map((entry) => {
      const times = [entry.updatedAt, entry.lastInteractionAt, entry.startedAt, entry.sessionStartedAt]
        .filter((value) => Number.isFinite(Number(value)))
        .map(Number);
      return { entry, ts: times.length ? Math.max(...times) : 0 };
    })
    .sort((a, b) => b.ts - a.ts)[0];
  const running = newest?.entry?.status === 'running';
  const inFlight = Boolean(running && newest.ts && Date.now() - newest.ts < GATEWAY_BUSY_MS);
  return {
    inFlight,
    status: inFlight ? 'active' : 'idle',
    latestInboundAt: newest?.ts ? new Date(newest.ts).toISOString() : null,
    latestResponseAt: null,
    sessionId: newest?.entry?.sessionId || null,
    runStatus: newest?.entry?.status || null,
    summary: inFlight ? 'OpenClaw meldet diese Session als laufend.' : null,
  };
}

async function readProfileRunState(profile) {
  return profile.source === 'openclaw' ? readOpenClawRunState(profile) : readGatewayRunState(profile);
}

function overlayProfileRunState(sessions, runState) {
  if (!runState?.inFlight || !sessions.length) return sessions;
  const activeTs = new Date(runState.latestInboundAt).getTime();
  const index = runState.sessionId ? sessions.findIndex((session) => session.id === runState.sessionId) : 0;
  const targetIndex = index >= 0 ? index : 0;
  const selected = sessions[targetIndex];
  const first = {
    ...selected,
    status: 'active',
    gatewayInFlight: true,
    updatedAt: runState.latestInboundAt || selected.updatedAt,
    updatedTs: Number.isFinite(activeTs) ? activeTs : selected.updatedTs,
    lastSummary: runState.summary || 'Gateway hat eine neue Nachricht angenommen und verarbeitet sie gerade…',
  };
  return [first, ...sessions.filter((_, sessionIndex) => sessionIndex !== targetIndex)].sort((a, b) => b.updatedTs - a.updatedTs);
}

async function discoverOpenClawProfiles() {
  const agentsDir = path.join(OPENCLAW_HOME, 'agents');
  if (!(await exists(agentsDir))) return [];
  const config = await safeReadJson(path.join(OPENCLAW_HOME, 'openclaw.json'), {});
  const configured = new Map((config?.agents?.list || []).map((agent) => [agent.id, agent]));
  const profiles = [];
  const enabledAgentIds = new Set((env('HERMES_ANI_OPENCLAW_AGENTS', 'HERMES_ROOM_OPENCLAW_AGENTS', ''))
    .split(',')
    .map((agentId) => agentId.trim())
    .filter(Boolean));
  for (const entry of await fs.readdir(agentsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !enabledAgentIds.has(entry.name)) continue;
    const agentRoot = path.join(agentsDir, entry.name);
    if (!(await exists(path.join(agentRoot, 'sessions')))) continue;
    const agentConfig = configured.get(entry.name) || {};
    const displayName = entry.name === 'ted' ? 'OpenClaw / Taddeus T' : `OpenClaw / ${agentConfig.name || entry.name}`;
    profiles.push({
      id: `openclaw-${entry.name}`,
      root: agentRoot,
      source: 'openclaw',
      agentId: entry.name,
      displayName,
    });
  }
  return profiles;
}

async function discoverProfileRoots() {
  const configuredRoots = parseList(env('HERMES_ANI_PROFILE_ROOTS', 'HERMES_ROOM_PROFILE_ROOTS'));
  const homeDir = os.homedir();
  const profileHomeRoot = homeDir.includes(`${path.sep}.hermes${path.sep}profiles${path.sep}`)
    ? path.resolve(homeDir, '..', '..', '..')
    : null;
  const candidates = uniq([
    ...configuredRoots,
    process.env.HERMES_HOME,
    path.join(homeDir, '.hermes'),
    profileHomeRoot,
  ].map(expandHome));

  const roots = [];
  for (const root of candidates) {
    if (await exists(path.join(root, 'sessions'))) {
      roots.push({ id: root.endsWith('/.hermes') ? 'default' : path.basename(root), root });
    }
    const profilesDir = path.join(root, 'profiles');
    if (await exists(profilesDir)) {
      for (const entry of await fs.readdir(profilesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const profileRoot = path.join(profilesDir, entry.name);
        if (await exists(path.join(profileRoot, 'sessions'))) {
          roots.push({ id: entry.name, root: profileRoot });
        }
      }
    }
  }

  const byRealRoot = new Map();
  for (const item of [...roots, ...(await discoverOpenClawProfiles())]) {
    const realRoot = await fs.realpath(item.root).catch(() => item.root);
    if (!byRealRoot.has(realRoot)) byRealRoot.set(realRoot, { source: 'hermes', ...item });
  }
  return [...byRealRoot.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      return part?.text || part?.content || part?.type || '';
    }).filter(Boolean).join('\n');
  }
  if (content && typeof content === 'object') return JSON.stringify(content);
  return '';
}

function openClawContentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      if (part?.type === 'text') return part.text || '';
      if (part?.type === 'toolCall') {
        const args = part.arguments?.command || part.arguments?.message || part.arguments?.action || '';
        return `Tool-Aufruf: ${part.name || 'tool'}${args ? ` · ${summarizeText(args, 180)}` : ''}`;
      }
      if (part?.type === 'toolResult') return part.text || part.content || '';
      return part?.text || part?.content || part?.type || '';
    }).filter(Boolean).join('\n');
  }
  if (content && typeof content === 'object') return JSON.stringify(content);
  return '';
}

function summarizeText(text, max = 180) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function parseMaybeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function summarizeToolText(text, toolName = 'tool') {
  const parsed = parseMaybeJson(text);
  if (parsed && typeof parsed === 'object') {
    const candidate = parsed.error
      || parsed.message
      || parsed.output
      || parsed.content
      || parsed.status
      || parsed.exit_code;
    if (candidate !== undefined && candidate !== null) {
      const value = typeof candidate === 'string' ? candidate : JSON.stringify(candidate);
      return `${toolName}: ${summarizeText(value, 180)}`;
    }
  }
  return `${toolName}: ${summarizeText(text, 180) || 'abgeschlossen'}`;
}

function titleFromUserText(text, fallback) {
  const chunks = String(text || '')
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/^\[(System note|Note|Replying to):/i.test(part));
  return summarizeText(chunks[chunks.length - 1] || text || fallback, 80);
}

function roleLabel(role) {
  if (role === 'assistant') return 'Hermes';
  if (role === 'user') return 'Benutzer';
  if (role === 'tool') return 'Tool';
  return role || 'event';
}

async function readJsonl(file, { maxLines = 2500 } = {}) {
  const raw = await fs.readFile(file, 'utf8');
  const lines = raw.split('\n').filter(Boolean);
  const selected = lines.length > maxLines ? lines.slice(-maxLines) : lines;
  const items = [];
  for (const line of selected) {
    try {
      items.push(JSON.parse(line));
    } catch {
      // Ignore partial/corrupt lines while a session is being written.
    }
  }
  return items;
}

async function parseOpenClawSessionFile(file, profile, detail = false) {
  const stat = await fs.stat(file);
  const id = path.basename(file, '.jsonl');
  const items = await readJsonl(file, { maxLines: detail ? 5000 : 800 });
  const runState = await readOpenClawRunState(profile);
  const messages = items
    .filter((item) => item.type === 'message' && item.message?.role)
    .map((item, index) => {
      const message = item.message || {};
      const mappedRole = message.role === 'toolResult' ? 'tool' : message.role;
      const text = openClawContentToText(message.content);
      const toolCalls = Array.isArray(message.content)
        ? message.content.filter((part) => part?.type === 'toolCall').map((part) => part.name || 'tool')
        : [];
      const timestamp = typeof message.timestamp === 'number'
        ? new Date(message.timestamp).toISOString()
        : item.timestamp || message.timestamp || null;
      return {
        id: `${id}-${index}`,
        role: mappedRole,
        speaker: mappedRole === 'assistant' ? 'OpenClaw' : roleLabel(mappedRole),
        text,
        summary: mappedRole === 'tool' ? summarizeToolText(text, message.toolName || 'tool') : summarizeText(text, 260),
        timestamp,
        toolName: message.toolName || null,
        toolCalls,
        finishReason: message.stopReason || null,
      };
    });

  const visible = messages.filter((m) => m.role !== 'tool' || m.summary);
  const last = [...visible].reverse().find((m) => m.summary || m.toolCalls.length) || null;
  const firstUser = visible.find((m) => m.role === 'user');
  const assistantCount = visible.filter((m) => m.role === 'assistant').length;
  const toolCount = visible.filter((m) => m.role === 'tool').length;
  const activeAgeMs = Date.now() - stat.mtimeMs;
  const isRunningSession = runState.inFlight && (!runState.sessionId || runState.sessionId === id);
  const status = isRunningSession ? 'active' : statusFromSessionActivity(last?.role, activeAgeMs);
  const tools = [...new Set(visible.flatMap((m) => [m.toolName, ...m.toolCalls]).filter(Boolean))].slice(0, 12);

  return {
    id,
    profileId: profile.id,
    root: profile.root,
    file,
    title: titleFromUserText(firstUser?.text, `${profile.displayName || profile.id} Session`),
    lastSummary: last?.summary || 'Noch kein sichtbarer Inhalt',
    lastRole: last?.role || 'unknown',
    status,
    updatedAt: stat.mtime.toISOString(),
    updatedTs: stat.mtimeMs,
    messageCount: visible.length,
    assistantCount,
    toolCount,
    tools,
    resumeCommand: `OpenClaw session file: ${file}`,
    messages: detail ? visible : undefined,
  };
}

async function parseSessionFile(file, profileId, root, detail = false, source = 'hermes', profile = null) {
  if (source === 'openclaw') return parseOpenClawSessionFile(file, profile || { id: profileId, root, source }, detail);
  const stat = await fs.stat(file);
  const id = path.basename(file, '.jsonl');
  const items = await readJsonl(file, { maxLines: detail ? 5000 : 600 });
  const messages = items
    .filter((item) => item.role && item.role !== 'session_meta')
    .map((item, index) => {
      const text = contentToText(item.content);
      const toolCalls = Array.isArray(item.tool_calls) ? item.tool_calls.map((call) => call?.function?.name || call?.name || call?.type || 'tool') : [];
      const toolName = item.name || item.tool_name || null;
      return {
        id: `${id}-${index}`,
        role: item.role,
        speaker: roleLabel(item.role),
        text,
        summary: item.role === 'tool' ? summarizeToolText(text, toolName || 'tool') : summarizeText(text, 260),
        timestamp: item.timestamp || null,
        toolName,
        toolCalls,
        finishReason: item.finish_reason || null,
      };
    });

  const visible = messages.filter((m) => m.role !== 'tool' || m.summary);
  const last = [...visible].reverse().find((m) => m.summary || m.toolCalls.length) || null;
  const firstUser = visible.find((m) => m.role === 'user');
  const assistantCount = visible.filter((m) => m.role === 'assistant').length;
  const toolCount = visible.filter((m) => m.role === 'tool').length;
  const activeAgeMs = Date.now() - stat.mtimeMs;
  const status = statusFromSessionActivity(last?.role, activeAgeMs);
  const tools = [...new Set(visible.flatMap((m) => [m.toolName, ...m.toolCalls]).filter(Boolean))].slice(0, 12);

  return {
    id,
    profileId,
    root,
    file,
    title: titleFromUserText(firstUser?.text, id.replace(/^session_/, '')) || 'Hermes Session',
    lastSummary: last?.summary || 'Noch kein sichtbarer Inhalt',
    lastRole: last?.role || 'unknown',
    status,
    updatedAt: stat.mtime.toISOString(),
    updatedTs: stat.mtimeMs,
    messageCount: visible.length,
    assistantCount,
    toolCount,
    tools,
    resumeCommand: `HERMES_HOME=${JSON.stringify(root)} hermes --resume ${id}`,
    messages: detail ? visible : undefined,
  };
}

async function getProfileById(id) {
  const profiles = await discoverProfileRoots();
  return profiles.find((p) => p.id === id || encodeURIComponent(p.id) === id);
}

async function ensureSessionWatchers() {
  const profiles = await discoverProfileRoots();
  for (const profile of profiles) {
    const sessionsDir = path.join(profile.root, 'sessions');
    if (!watchedDirs.has(sessionsDir) && await exists(sessionsDir)) {
      try {
        const watcher = fssync.watch(sessionsDir, { persistent: false }, (eventType, filename) => {
          const name = filename ? String(filename) : '';
          if (name && !name.endsWith('.jsonl') && !name.endsWith('sessions.json')) return;
          debounceBroadcast(sessionsDir, {
            profileId: profile.id,
            root: profile.root,
            eventType,
            filename: name || null,
            at: new Date().toISOString(),
          });
        });
        watcher.on('error', (error) => {
          broadcast('watch_error', { profileId: profile.id, message: error.message });
        });
        watchedDirs.set(sessionsDir, watcher);
      } catch (error) {
        console.warn(`Could not watch ${sessionsDir}: ${error.message}`);
      }
    }

    const gatewayLog = path.join(profile.root, 'logs', 'gateway.log');
    if (!watchedLogs.has(gatewayLog) && await exists(gatewayLog)) {
      try {
        const watcher = fssync.watch(gatewayLog, { persistent: false }, (eventType) => {
          debounceBroadcast(gatewayLog, {
            profileId: profile.id,
            root: profile.root,
            eventType,
            filename: 'gateway.log',
            source: 'gateway_log',
            at: new Date().toISOString(),
          });
        });
        watcher.on('error', (error) => {
          broadcast('watch_error', { profileId: profile.id, message: error.message });
        });
        watchedLogs.set(gatewayLog, watcher);
      } catch (error) {
        console.warn(`Could not watch ${gatewayLog}: ${error.message}`);
      }
    }
  }
}

async function listSessions(profile, query = '') {
  const sessionsDir = path.join(profile.root, 'sessions');
  const entries = await fs.readdir(sessionsDir, { withFileTypes: true });
  const jsonl = entries
    .filter((e) => e.isFile() && e.name.endsWith('.jsonl'))
    .filter((e) => profile.source !== 'openclaw' || (!e.name.endsWith('.trajectory.jsonl') && !e.name.includes('.reset.') && !e.name.includes('.deleted.') && !e.name.includes('.codex-app-server.')))
    .map((e) => path.join(sessionsDir, e.name));

  const sessions = [];
  for (const file of jsonl) {
    try {
      const session = await parseSessionFile(file, profile.id, profile.root, false, profile.source, profile);
      sessions.push(session);
    } catch (error) {
      sessions.push({
        id: path.basename(file, '.jsonl'),
        profileId: profile.id,
        root: profile.root,
        file,
        title: 'Fehler beim Lesen',
        lastSummary: error.message,
        status: 'error',
        updatedAt: null,
        updatedTs: 0,
        messageCount: 0,
        assistantCount: 0,
        toolCount: 0,
        tools: [],
      });
    }
  }

  const q = query.trim().toLowerCase();
  return sessions
    .filter((s) => !q || `${s.title} ${s.lastSummary} ${s.tools.join(' ')}`.toLowerCase().includes(q))
    .sort((a, b) => b.updatedTs - a.updatedTs);
}

function statusFromSessionActivity(lastRole, activeAgeMs) {
  if (lastRole === 'user' && activeAgeMs < WAITING_MS) return 'waiting';
  if (activeAgeMs < RECENT_ACTIVE_MS && lastRole && lastRole !== 'assistant') return 'active';
  return 'idle';
}

async function readLatestVisibleSessionRole(file) {
  try {
    const raw = await fs.readFile(file, 'utf8');
    const lines = raw.split('\n').filter(Boolean).slice(-120).reverse();
    for (const line of lines) {
      try {
        const item = JSON.parse(line);
        const role = item?.message?.role || item?.role;
        if (!role || role === 'session_meta') continue;
        if (role === 'toolResult') return 'tool';
        return role;
      } catch {
        // Ignore partial live writes.
      }
    }
  } catch {
    // Missing or unreadable files are treated as idle by the caller.
  }
  return null;
}

async function getProfileSessionStats(profile) {
  const sessionsDir = path.join(profile.root, 'sessions');
  if (!fssync.existsSync(sessionsDir)) {
    return { sessionCount: 0, latestSessionAt: null, latestSessionTs: 0 };
  }
  const sessionFiles = (await fs.readdir(sessionsDir)).filter((name) => name.endsWith('.jsonl'));
  let latestSessionTs = 0;
  let latestSessionFile = null;
  for (const name of sessionFiles) {
    const file = path.join(sessionsDir, name);
    const stat = await fs.stat(file).catch(() => null);
    if (stat && stat.mtimeMs > latestSessionTs) {
      latestSessionTs = stat.mtimeMs;
      latestSessionFile = file;
    }
  }
  const latestSessionLastRole = latestSessionFile ? await readLatestVisibleSessionRole(latestSessionFile) : null;
  const latestSessionStatus = latestSessionTs ? statusFromSessionActivity(latestSessionLastRole, Date.now() - latestSessionTs) : 'idle';
  return {
    sessionCount: sessionFiles.length,
    latestSessionAt: latestSessionTs ? new Date(latestSessionTs).toISOString() : null,
    latestSessionTs,
    latestSessionLastRole,
    latestSessionStatus,
  };
}

async function enrichProfile(profile) {
  const stats = await getProfileSessionStats(profile);
  const gatewayState = await readProfileRunState(profile);
  let profileStatus = gatewayState.inFlight ? 'active' : stats.latestSessionStatus || 'idle';
  return { ...profile, ...stats, status: profileStatus, gatewayState };
}

function statusSignature(profiles) {
  return profiles
    .map((profile) => [
      profile.id,
      profile.status,
      profile.sessionCount,
      profile.latestSessionAt || '',
      profile.latestSessionStatus || '',
      profile.latestSessionLastRole || '',
      profile.gatewayState?.latestInboundAt || '',
      profile.gatewayState?.latestResponseAt || '',
      profile.gatewayState?.inFlight ? '1' : '0',
    ].join('|'))
    .join('::');
}

async function getEnrichedProfiles() {
  const profiles = await discoverProfileRoots();
  return Promise.all(profiles.map(enrichProfile));
}

function safePrivateAssetFile(rawAssetPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(String(rawAssetPath || ''));
  } catch {
    return null;
  }
  if (!decoded || decoded.includes('\0')) return null;
  const normalized = path.normalize(decoded).replace(/^([/\\])+/, '');
  if (!normalized || normalized.startsWith('..') || path.isAbsolute(normalized)) return null;
  if (!allowedPrivateAssetExts.has(path.extname(normalized).toLowerCase())) return null;

  for (const root of privateAssetRoots) {
    const resolvedRoot = path.resolve(root);
    const file = path.resolve(resolvedRoot, normalized);
    if (file === resolvedRoot || !file.startsWith(`${resolvedRoot}${path.sep}`)) continue;
    if (!fssync.existsSync(file)) continue;
    try {
      const realRoot = fssync.realpathSync.native(resolvedRoot);
      const realFile = fssync.realpathSync.native(file);
      if (realFile === realRoot || !realFile.startsWith(`${realRoot}${path.sep}`)) continue;
      return realFile;
    } catch {
      continue;
    }
  }
  return null;
}

function privateAssetType(file) {
  return {
    '.gif': 'image/gif',
    '.json': 'application/json',
    '.mp4': 'video/mp4',
    '.png': 'image/png',
    '.webm': 'video/webm',
    '.webp': 'image/webp',
  }[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function servePrivateAsset(file, req, res) {
  const stat = fssync.statSync(file);
  res.setHeader('Content-Type', privateAssetType(file));
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (req.method === 'HEAD') return res.end();
  return fssync.createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
}

app.get('/api/private-assets/agents/:agent/:file', (req, res) => {
  const file = safePrivateAssetFile(`agents/${req.params.agent}/${req.params.file}`);
  if (!file) return res.status(404).json({ error: 'private_asset_not_found' });
  return servePrivateAsset(file, req, res);
});

app.use('/api/private-assets', (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  const file = safePrivateAssetFile(req.path.slice(1));
  if (!file) return res.status(404).json({ error: 'private_asset_not_found' });
  return servePrivateAsset(file, req, res);
});

app.get('/api/health', async (_req, res) => {
  await ensureSessionWatchers();
  const profiles = await discoverProfileRoots();
  res.json({ ok: true, profiles: profiles.length, sessionWatchers: watchedDirs.size, logWatchers: watchedLogs.size, watchers: watchedDirs.size + watchedLogs.size, eventClients: eventClients.size, port: PORT, now: new Date().toISOString() });
});

app.get('/api/events', async (req, res) => {
  await ensureSessionWatchers();
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  eventClients.add(res);
  sendEvent(res, 'connected', { ok: true, watchers: watchedDirs.size + watchedLogs.size, sessionWatchers: watchedDirs.size, logWatchers: watchedLogs.size, at: new Date().toISOString() });
  const heartbeat = setInterval(() => sendEvent(res, 'heartbeat', { at: new Date().toISOString() }), 30000);
  req.on('close', () => {
    clearInterval(heartbeat);
    eventClients.delete(res);
  });
});

app.get('/api/profiles', async (_req, res) => {
  const enriched = await getEnrichedProfiles();
  res.json({ profiles: enriched });
});

app.get('/api/profile-statuses', async (_req, res) => {
  const profiles = await getEnrichedProfiles();
  res.json({
    profiles: profiles.map((profile) => ({
      id: profile.id,
      displayName: profile.displayName,
      source: profile.source,
      sessionCount: profile.sessionCount,
      status: profile.status,
      latestSessionAt: profile.latestSessionAt,
      latestSessionStatus: profile.latestSessionStatus,
      latestSessionLastRole: profile.latestSessionLastRole,
      gatewayState: profile.gatewayState,
    })),
    pollMs: STATUS_POLL_MS,
    now: new Date().toISOString(),
  });
});

app.get('/api/sessions', async (req, res) => {
  const profiles = await discoverProfileRoots();
  const profile = req.query.profile
    ? profiles.find((p) => p.id === req.query.profile)
    : profiles[0];
  if (!profile) return res.json({ profile: null, sessions: [] });
  let sessions = await listSessions(profile, String(req.query.q || ''));
  sessions = overlayProfileRunState(sessions, await readProfileRunState(profile));
  res.json({ profile, sessions });
});

function safeSessionFile(profile, sessionId) {
  const decodedId = decodeURIComponent(String(sessionId || ''));
  if (!/^[A-Za-z0-9_.-]+$/.test(decodedId)) return null;
  const sessionsDir = path.resolve(profile.root, 'sessions');
  const file = path.resolve(sessionsDir, `${decodedId}.jsonl`);
  if (!file.startsWith(`${sessionsDir}${path.sep}`)) return null;
  return file;
}

app.get('/api/sessions/:profileId/:sessionId', async (req, res) => {
  const profile = await getProfileById(req.params.profileId);
  if (!profile) return res.status(404).json({ error: 'profile_not_found' });
  const file = safeSessionFile(profile, req.params.sessionId);
  if (!file) return res.status(400).json({ error: 'invalid_session_id' });
  if (!(await exists(file))) return res.status(404).json({ error: 'session_not_found' });
  const session = await parseSessionFile(file, profile.id, profile.root, true, profile.source, profile);
  res.json({ session });
});

function startStatusPolling() {
  if (statusPollTimer) return;
  statusPollTimer = setInterval(async () => {
    try {
      const profiles = await getEnrichedProfiles();
      const signature = statusSignature(profiles);
      if (signature !== lastStatusSignature) {
        lastStatusSignature = signature;
        broadcast('profile_status_changed', {
          profiles: profiles.map((profile) => ({
            id: profile.id,
            status: profile.status,
            sessionCount: profile.sessionCount,
            latestSessionAt: profile.latestSessionAt,
            gatewayState: profile.gatewayState,
          })),
          at: new Date().toISOString(),
          pollMs: STATUS_POLL_MS,
        });
      }
    } catch (error) {
      broadcast('watch_error', { profileId: null, message: `Status-Polling fehlgeschlagen: ${error.message}` });
    }
  }, STATUS_POLL_MS);
  statusPollTimer.unref?.();
}

if (process.env.NODE_ENV === 'production') {
  const dist = path.join(projectRoot, 'dist');
  app.use(express.static(dist));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(PORT, HOST, async () => {
  await ensureSessionWatchers();
  startStatusPolling();
  console.log(`Hermes_Ani_Agents API listening on http://${HOST}:${PORT} (${watchedDirs.size} session watchers, ${watchedLogs.size} log watchers, ${STATUS_POLL_MS}ms status poll)`);
});
