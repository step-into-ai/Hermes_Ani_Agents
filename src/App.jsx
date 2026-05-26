import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Bot, Clock, FileText, RefreshCw, Search, Terminal, Wrench } from 'lucide-react';

const API = import.meta.env.VITE_API_BASE || '';

const SUNNY_AGENTS = [
  {
    id: 'lysop',
    label: 'Lysop',
    room: 'Systemraum',
    role: 'Pi · Inventar · Systempflege',
    profileIds: ['lysop'],
    sprite: 'sunny-lysop',
    accent: '#f2b96a',
  },
  {
    id: 'zorro',
    label: 'Zorro',
    room: 'Reviewraum',
    role: 'Review · Sport · Wächter',
    profileIds: ['zorro'],
    sprite: 'sunny-zorro',
    accent: '#92e6a7',
  },
  {
    id: 'chopper',
    label: 'Chopper / Olymp Main',
    room: 'Olymp Zentrale',
    role: 'Olymp · Main · Sunny',
    profileIds: ['default', 'main', 'chopper', 'olymp'],
    sprite: 'sunny-chopper',
    accent: '#f4a3b8',
  },
];

const STATE_BY_STATUS = {
  active: 'working',
  waiting: 'thinking',
  idle: 'idle',
  error: 'error',
  missing: 'idle',
};

const VIEW_LABELS = {
  lobby: 'Lobby',
  working: 'Working Room',
  archive: 'Archiv',
};

function timeAgo(iso) {
  if (!iso) return 'unbekannt';
  const seconds = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `vor ${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `vor ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `vor ${hours}h`;
  return new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
}

function statusLabel(status) {
  return {
    active: 'arbeitet',
    waiting: 'denkt',
    idle: 'ruht',
    error: 'braucht Hilfe',
    missing: 'nicht verbunden',
  }[status] || status || 'unbekannt';
}

function stateForStatus(status) {
  return STATE_BY_STATUS[status] || 'idle';
}

function agentName(profileId) {
  return {
    default: 'Chopper / Olymp Main',
    main: 'Chopper / Olymp Main',
    chopper: 'Chopper / Olymp Main',
    olymp: 'Chopper / Olymp Main',
    lysop: 'Lysop',
    zorro: 'Zorro',
  }[profileId] || profileId;
}

function findAgentProfile(agent, profiles) {
  return agent.profileIds
    .map((id) => profiles.find((profile) => profile.id === id))
    .find(Boolean) || null;
}

function pickAgentStatus(profile, preview, liveStatus) {
  if (!profile) return 'missing';
  if (liveStatus === 'error' || preview?.status === 'error') return 'error';
  if (liveStatus === 'active') return 'active';
  if (profile.status === 'active') return 'active';
  if (preview?.status === 'active') return 'active';
  if (liveStatus === 'waiting') return 'waiting';
  if (preview?.status === 'waiting') return 'waiting';
  return liveStatus || profile.status || 'idle';
}

function statusReason(profile, preview, liveStatus) {
  const gateway = liveStatus?.gatewayState || profile?.gatewayState;
  if (!profile) return 'Profil noch nicht gefunden';
  if (gateway?.inFlight) return 'Telegram inbound · Antwort entsteht';
  if (preview?.gatewayInFlight) return 'Gateway verarbeitet gerade';
  if (profile.status === 'active') return 'Session frisch geschrieben';
  if (preview?.status === 'waiting') return 'wartet auf Agent-Antwort';
  if (preview?.status === 'error') return 'letzte Session meldet Fehler';
  return preview ? `letzte Aktivität ${timeAgo(preview.updatedAt)}` : 'keine aktuelle Aktivität';
}

function AgentSprite({ agent, status, size = 320 }) {
  const state = stateForStatus(status);
  const animatedSrc = `${API}/api/private-assets/agents/${agent.sprite}/${state}-ui.webm`;
  const stillSrc = `${API}/api/private-assets/agents/${agent.sprite}/${state}-poster.png`;
  const [showStill, setShowStill] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    setShowStill(false);
    setPosterFailed(false);
  }, [animatedSrc, stillSrc]);

  if (posterFailed) {
    return (
      <div className="agent-avatar-frame" style={{ '--avatar-size': `${size}px` }}>
        <div
          className={`agent-video agent-fallback state-${state}`}
          aria-label={`${agent.label} ${state} Platzhalter`}
        >
          <span>{agent.label.slice(0, 1)}</span>
          <small>{statusLabel(status)}</small>
        </div>
      </div>
    );
  }

  return (
    <div className="agent-avatar-frame" style={{ '--avatar-size': `${size}px` }}>
      {showStill ? (
        <img
          key={stillSrc}
          className={`agent-video state-${state}`}
          src={stillSrc}
          alt={`${agent.label} ${state}`}
          loading="eager"
          decoding="async"
          draggable="false"
          onError={() => setPosterFailed(true)}
        />
      ) : (
        <video
          key={animatedSrc}
          className={`agent-video state-${state}`}
          poster={stillSrc}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          aria-label={`${agent.label} ${state}`}
          onError={() => setShowStill(true)}
        >
          <source src={animatedSrc} type="video/webm" onError={() => setShowStill(true)} />
        </video>
      )}
    </div>
  );
}

function AgentStation({ agent, profile, preview, liveStatus, selected, onSelect }) {
  const status = pickAgentStatus(profile, preview, liveStatus?.status);
  const reason = statusReason(profile, preview, liveStatus);

  return (
    <button
      className={`agent-card status-${status} ${selected ? 'selected' : ''}`}
      onClick={onSelect}
      style={{ '--agent-accent': agent.accent }}
      disabled={!profile}
    >
      <div className="agent-card-topline">
        <span>{agent.room}</span>
        <span className={`status-pill ${status}`}>{statusLabel(status)}</span>
      </div>
      <div className="agent-card-stage">
        <div className="agent-glow" />
        <AgentSprite agent={agent} status={status} />
      </div>
      <div className="agent-card-copy">
        <p>{agent.role}</p>
        <h2>{agent.label}</h2>
        <small>{reason}</small>
      </div>
      <div className="agent-card-metrics">
        <span>{profile ? `${profile.sessionCount || 0} Sessions` : 'Profil fehlt'}</span>
        <span>{preview ? timeAgo(preview.updatedAt) : 'kein Snapshot'}</span>
      </div>
    </button>
  );
}

function SessionRow({ session, selected, onClick }) {
  return (
    <button className={`session-row ${selected ? 'selected' : ''}`} onClick={onClick}>
      <span className={`dot ${session.status}`} />
      <div>
        <strong>{session.title}</strong>
        <small>{statusLabel(session.status)} · {timeAgo(session.updatedAt)} · {session.messageCount} Messages</small>
      </div>
    </button>
  );
}

function Message({ message }) {
  const hasFullText = message.text && message.text !== message.summary;
  return (
    <div className={`message ${message.role}`}>
      <div className="message-head">
        <span>{message.speaker}</span>
        {message.toolName ? <code>{message.toolName}</code> : null}
        {message.timestamp ? <small>{timeAgo(message.timestamp)}</small> : null}
      </div>
      {message.summary ? <p>{message.summary}</p> : null}
      {hasFullText ? (
        <details className="message-full-text">
          <summary>Volltext anzeigen</summary>
          <pre>{message.text}</pre>
        </details>
      ) : null}
      {message.toolCalls?.length ? (
        <div className="tool-pills">
          {message.toolCalls.map((tool, index) => <span key={`${tool}-${index}`}>{tool}</span>)}
        </div>
      ) : null}
    </div>
  );
}

function EmptyDetail() {
  return <div className="empty detail-empty">Wähle eine Session im Working Room oder Archiv aus.</div>;
}

export default function App() {
  const [view, setView] = useState('lobby');
  const [profiles, setProfiles] = useState([]);
  const [profile, setProfile] = useState('lysop');
  const [sessions, setSessions] = useState([]);
  const [sessionSnapshots, setSessionSnapshots] = useState({});
  const [profileStatuses, setProfileStatuses] = useState({});
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [liveStatus, setLiveStatus] = useState('verbinde…');
  const sessionsRequestId = useRef(0);
  const detailRequestId = useRef(0);

  const visibleAgents = useMemo(() => SUNNY_AGENTS.map((agent) => ({
    ...agent,
    profile: findAgentProfile(agent, profiles),
  })), [profiles]);

  const visibleProfileOptions = useMemo(() => visibleAgents
    .filter((agent) => agent.profile)
    .map((agent) => ({ id: agent.profile.id, label: agent.label, count: agent.profile.sessionCount || 0 })), [visibleAgents]);
  const profileOptions = useMemo(() => profiles
    .map((item) => ({ id: item.id, label: item.displayName || agentName(item.id), count: item.sessionCount || 0, source: item.source || 'hermes' })), [profiles]);

  const selectedProfileRecord = useMemo(() => profiles.find((item) => item.id === profile), [profiles, profile]);
  const selectedAgent = useMemo(() => {
    const matched = visibleAgents.find((agent) => agent.profile?.id === profile);
    if (matched) return matched;
    if (selectedProfileRecord) {
      return {
        id: selectedProfileRecord.id,
        label: selectedProfileRecord.displayName || agentName(selectedProfileRecord.id),
        room: selectedProfileRecord.source === 'openclaw' ? 'OpenClaw' : 'Hermes Profil',
        role: selectedProfileRecord.source === 'openclaw' ? 'OpenClaw Agent' : 'Hermes Agent',
        profileIds: [selectedProfileRecord.id],
        sprite: `profile-${selectedProfileRecord.id}`,
        accent: '#9bbcff',
        profile: selectedProfileRecord,
      };
    }
    return visibleAgents[0];
  }, [visibleAgents, profiles, profile, selectedProfileRecord]);
  const selectedProfile = selectedAgent?.profile;
  const selectedPreview = sessionSnapshots[selectedProfile?.id]?.[0];
  const selectedLive = profileStatuses[selectedProfile?.id];
  const selectedStatus = pickAgentStatus(selectedProfile, selectedPreview, selectedLive?.status);
  const selected = sessions.find((s) => s.id === selectedId);
  const toolCount = useMemo(() => new Set(sessions.flatMap((s) => s.tools || [])).size, [sessions]);
  const activeAgentCount = useMemo(() => visibleAgents.filter((agent) => pickAgentStatus(agent.profile, sessionSnapshots[agent.profile?.id]?.[0], profileStatuses[agent.profile?.id]?.status) === 'active').length, [visibleAgents, sessionSnapshots, profileStatuses]);

  function applyProfileStatuses(items = []) {
    const statusMap = Object.fromEntries(items.map((item) => [item.id, item]));
    setProfileStatuses(statusMap);
    setProfiles((current) => current.map((item) => statusMap[item.id] ? { ...item, ...statusMap[item.id] } : item));
  }

  async function loadProfileStatuses() {
    const res = await fetch(`${API}/api/profile-statuses`);
    if (!res.ok) throw new Error('Profilstatus konnte nicht geladen werden');
    const data = await res.json();
    applyProfileStatuses(data.profiles || []);
    return data;
  }

  async function loadAgentSnapshots(nextProfiles = profiles) {
    const next = {};
    await Promise.all(SUNNY_AGENTS.map(async (agent) => {
      const agentProfile = findAgentProfile(agent, nextProfiles);
      if (!agentProfile) return;
      const res = await fetch(`${API}/api/sessions?profile=${encodeURIComponent(agentProfile.id)}`);
      if (!res.ok) return;
      const data = await res.json();
      next[agentProfile.id] = (data.sessions || []).slice(0, 3);
    }));
    setSessionSnapshots(next);
  }

  async function loadProfiles() {
    const res = await fetch(`${API}/api/profiles`);
    if (!res.ok) throw new Error('Profile konnten nicht geladen werden');
    const data = await res.json();
    const nextProfiles = data.profiles || [];
    setProfiles(nextProfiles);
    await loadAgentSnapshots(nextProfiles);
    const agentProfiles = SUNNY_AGENTS.map((agent) => findAgentProfile(agent, nextProfiles)).filter(Boolean);
    const preferredProfiles = agentProfiles.length ? agentProfiles : nextProfiles;
    if (preferredProfiles.length && !nextProfiles.some((item) => item.id === profile)) {
      setProfile(preferredProfiles[0].id);
    }
    return nextProfiles;
  }

  async function loadSessions(nextProfile = profile, nextQuery = query) {
    if (!nextProfile) return;
    const requestId = ++sessionsRequestId.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ profile: nextProfile });
      if (nextQuery) params.set('q', nextQuery);
      const res = await fetch(`${API}/api/sessions?${params}`);
      if (!res.ok) throw new Error('Sessions konnten nicht geladen werden');
      const data = await res.json();
      if (requestId !== sessionsRequestId.current) return;
      const nextSessions = data.sessions || [];
      setSessions(nextSessions);
      setSelectedId((current) => current && nextSessions.some((s) => s.id === current) ? current : nextSessions[0]?.id || null);
    } finally {
      if (requestId === sessionsRequestId.current) setLoading(false);
    }
  }

  async function loadDetail(nextProfile = profile, id = selectedId) {
    const requestId = ++detailRequestId.current;
    if (!nextProfile || !id) return setDetail(null);
    setDetail(null);
    const res = await fetch(`${API}/api/sessions/${encodeURIComponent(nextProfile)}/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error('Transkript konnte nicht geladen werden');
    const data = await res.json();
    if (requestId !== detailRequestId.current) return;
    setDetail(data.session);
  }

  async function refresh() {
    try {
      setError(null);
      const nextProfiles = await loadProfiles();
      const firstAgentProfile = SUNNY_AGENTS.map((agent) => findAgentProfile(agent, nextProfiles)).find(Boolean);
      const activeProfile = nextProfiles.some((item) => item.id === profile) ? profile : firstAgentProfile?.id || nextProfiles[0]?.id;
      if (activeProfile) await loadSessions(activeProfile, query);
      await loadProfileStatuses();
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  function selectProfile(nextProfile, nextView = view) {
    if (!nextProfile) return;
    setSelectedId(null);
    setDetail(null);
    setError(null);
    setProfile(nextProfile);
    setView(nextView);
  }

  function submitSearch(event) {
    event.preventDefault();
    setView('archive');
    loadSessions(profile, query).catch((err) => setError(err.message));
  }

  useEffect(() => { refresh(); }, []);
  useEffect(() => { loadSessions(profile, query).catch((err) => setError(err.message)); }, [profile]);
  useEffect(() => { loadDetail(profile, selectedId).catch((err) => setError(err.message)); }, [profile, selectedId]);

  useEffect(() => {
    const source = new EventSource(`${API}/api/events`);
    let reloadTimer;

    function scheduleReload(eventProfileId) {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        setLiveStatus(`Live-Update ${new Date().toLocaleTimeString('de-DE')}`);
        loadProfiles().catch((err) => setError(err.message));
        if (!eventProfileId || eventProfileId === profile) {
          loadSessions(profile, query).catch((err) => setError(err.message));
          if (selectedId) loadDetail(profile, selectedId).catch((err) => setError(err.message));
        }
      }, 220);
    }

    source.addEventListener('connected', (event) => {
      const data = JSON.parse(event.data || '{}');
      setLiveStatus(`live · ${data.watchers || 0} Watcher`);
    });
    source.addEventListener('sessions_changed', (event) => {
      const data = JSON.parse(event.data || '{}');
      scheduleReload(data.profileId);
    });
    source.addEventListener('profile_status_changed', (event) => {
      const data = JSON.parse(event.data || '{}');
      applyProfileStatuses(data.profiles || []);
      setLiveStatus(`Status live · ${new Date(data.at || Date.now()).toLocaleTimeString('de-DE')}`);
      if ((data.profiles || []).some((item) => item.id === profile && item.status === 'active')) {
        loadSessions(profile, query).catch((err) => setError(err.message));
      }
    });
    source.addEventListener('watch_error', (event) => {
      const data = JSON.parse(event.data || '{}');
      setLiveStatus(`Watcher-Fehler: ${data.message || 'unbekannt'}`);
    });
    source.onerror = () => setLiveStatus('Live getrennt · Polling-Fallback');

    return () => {
      clearTimeout(reloadTimer);
      source.close();
    };
  }, [profile, query, selectedId]);

  useEffect(() => {
    const statusTimer = setInterval(() => {
      loadProfileStatuses().catch(() => setLiveStatus('Status-Polling wartet…'));
    }, 1500);
    const refreshTimer = setInterval(() => {
      loadProfiles().catch(() => {});
      loadSessions(profile, query).catch(() => {});
    }, 30000);
    return () => {
      clearInterval(statusTimer);
      clearInterval(refreshTimer);
    };
  }, [profile, query]);

  const detailMessages = (detail?.messages || []).slice(-80);

  return (
    <div className="app-shell">
      <header className="hero compact-hero">
        <div>
          <p className="eyebrow">Hermes_Ani_Agents · Sunny Crew Office</p>
          <h1>Ani Agents</h1>
          <p>Cleanes Agentenbüro mit Lobby, Working Room und Archiv — live aus Hermes-Sessions und Gateway-Logs.</p>
        </div>
        <div className="hero-actions">
          <span className="live-pill"><Activity size={14} /> {liveStatus}</span>
          <button className="refresh" onClick={refresh}><RefreshCw size={17} /> Aktualisieren</button>
        </div>
      </header>

      <nav className="room-tabs" aria-label="Hermes_Ani_Agents Bereiche">
        {Object.entries(VIEW_LABELS).map(([id, label]) => (
          <button key={id} className={view === id ? 'active' : ''} onClick={() => setView(id)}>{label}</button>
        ))}
      </nav>

      {error ? <div className="error">{error}</div> : null}

      {view === 'lobby' ? (
        <main className="lobby-view">
          <section className="lobby-stage">
            <div className="stage-header">
              <div>
                <p className="eyebrow">Lobby</p>
                <h2>Wer ist gerade wach?</h2>
              </div>
              <div className="stage-summary">
                <span><Bot size={15} /> {visibleProfileOptions.length} Agenten</span>
                <span><Activity size={15} /> {activeAgentCount} arbeitet</span>
              </div>
            </div>
            <div className="agent-grid">
              {visibleAgents.map((agent) => (
                <AgentStation
                  key={agent.id}
                  agent={agent}
                  profile={agent.profile}
                  preview={sessionSnapshots[agent.profile?.id]?.[0]}
                  liveStatus={profileStatuses[agent.profile?.id]}
                  selected={agent.profile?.id === profile}
                  onSelect={() => selectProfile(agent.profile?.id, 'working')}
                />
              ))}
            </div>
          </section>

          <section className="lobby-strip">
            {visibleAgents.map((agent) => {
              const agentProfile = agent.profile;
              const preview = sessionSnapshots[agentProfile?.id]?.[0];
              const live = profileStatuses[agentProfile?.id];
              const status = pickAgentStatus(agentProfile, preview, live?.status);
              return (
                <button key={agent.id} style={{ '--agent-accent': agent.accent }} onClick={() => selectProfile(agentProfile?.id, 'working')} disabled={!agentProfile}>
                  <span className={`dot ${status}`} />
                  <strong>{agent.label}</strong>
                  <small>{statusLabel(status)} · {statusReason(agentProfile, preview, live)}</small>
                </button>
              );
            })}
          </section>
        </main>
      ) : null}

      {view === 'working' ? (
        <main className="working-view" style={{ '--agent-accent': selectedAgent?.accent }}>
          <section className="working-room">
            <div className="working-visual">
              <div className="working-room-label">
                <p className="eyebrow">Working Room</p>
                <h2>{selectedAgent?.label}</h2>
                <span className={`status-pill ${selectedStatus}`}>{statusLabel(selectedStatus)}</span>
              </div>
              {selectedAgent ? <AgentSprite agent={selectedAgent} status={selectedStatus} size={360} /> : null}
              <div className="status-reason-card">
                <strong>{selectedAgent?.room}</strong>
                <span>{statusReason(selectedProfile, selectedPreview, selectedLive)}</span>
              </div>
            </div>

            <aside className="working-sidebar">
              <div className="agent-switcher">
                {visibleAgents.map((agent) => (
                  <button key={agent.id} className={agent.profile?.id === profile ? 'active' : ''} onClick={() => selectProfile(agent.profile?.id, 'working')} disabled={!agent.profile} style={{ '--agent-accent': agent.accent }}>
                    {agent.label}
                  </button>
                ))}
              </div>
              <label className="profile-select compact-select">
                Profil / Agent
                <select value={profile} onChange={(e) => selectProfile(e.target.value, 'working')}>
                  {profileOptions.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.count}</option>)}
                </select>
              </label>
              <div className="stats-grid compact">
                <div><FileText /><strong>{sessions.length}</strong><span>Sessions</span></div>
                <div><Wrench /><strong>{toolCount}</strong><span>Tools</span></div>
              </div>
              <div className="session-list panel-list">
                <div className="panel-title"><Clock size={16} /> Aktuelle Sessions</div>
                {sessions.slice(0, 10).map((session) => (
                  <SessionRow key={session.id} session={session} selected={session.id === selectedId} onClick={() => setSelectedId(session.id)} />
                ))}
                {!sessions.length && !loading ? <p className="empty">Keine Sessions gefunden.</p> : null}
                {loading ? <p className="empty">Lade Sessions…</p> : null}
              </div>
            </aside>

            <section className="detail-panel working-detail-panel">
              {selected ? (
                <>
                  <div className="detail-head">
                    <div>
                      <p className="eyebrow">{agentName(selected.profileId)} · {selected.profileId}</p>
                      <h2>{selected.title}</h2>
                    </div>
                    <span className={`status-pill ${selected.status}`}>{statusLabel(selected.status)}</span>
                  </div>
                  <div className="meta-list">
                    <span><FileText size={15} /> {selected.messageCount} Messages</span>
                    <span><Wrench size={15} /> {selected.toolCount} Tool-Events</span>
                    <span><Clock size={15} /> {timeAgo(selected.updatedAt)}</span>
                  </div>
                  <div className="resume-box">
                    <Terminal size={16} />
                    <code>{selected.resumeCommand}</code>
                  </div>
                  {selected.tools?.length ? (
                    <div className="tool-pills big">
                      {selected.tools.map((tool, index) => <span key={`${tool}-${index}`}>{tool}</span>)}
                    </div>
                  ) : null}
                  <div className="transcript">
                    {detailMessages.map((message) => <Message key={message.id} message={message} />)}
                  </div>
                </>
              ) : <EmptyDetail />}
            </section>
          </section>
        </main>
      ) : null}

      {view === 'archive' ? (
        <main className="archive-view">
          <section className="archive-tools">
            <label>
              Agent
              <select value={profile} onChange={(e) => selectProfile(e.target.value, 'archive')}>
                {profileOptions.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.count} Sessions</option>)}
              </select>
            </label>
            <form onSubmit={submitSearch} className="search-box">
              <Search size={18} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Sessions suchen…" />
            </form>
          </section>

          <section className="archive-grid">
            <div className="sessions-panel clean-panel">
              <div className="panel-title"><Clock size={16} /> Archiv · {agentName(profile)}</div>
              <div className="session-list">
                {sessions.map((session) => (
                  <SessionRow key={session.id} session={session} selected={session.id === selectedId} onClick={() => setSelectedId(session.id)} />
                ))}
                {!sessions.length && !loading ? <p className="empty">Keine Sessions gefunden.</p> : null}
                {loading ? <p className="empty">Lade Sessions…</p> : null}
              </div>
            </div>

            <aside className="detail-panel archive-detail">
              {selected ? (
                <>
                  <div className="detail-head">
                    <div>
                      <p className="eyebrow">{selected.profileId}</p>
                      <h2>{selected.title}</h2>
                    </div>
                    <span className={`status-pill ${selected.status}`}>{statusLabel(selected.status)}</span>
                  </div>
                  <div className="meta-list">
                    <span><FileText size={15} /> {selected.messageCount} Messages</span>
                    <span><Wrench size={15} /> {selected.toolCount} Tool-Events</span>
                    <span><Clock size={15} /> {timeAgo(selected.updatedAt)}</span>
                  </div>
                  <div className="transcript">
                    {detailMessages.map((message) => <Message key={message.id} message={message} />)}
                  </div>
                </>
              ) : <EmptyDetail />}
            </aside>
          </section>
        </main>
      ) : null}
    </div>
  );
}
