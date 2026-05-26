# Publishing Hermes_Ani_Agents

Recommended public-release mode:

- Publish code, docs and package files.
- Do not publish local `.env`, logs, `dist/`, `node_modules/`, or private/fan-art media.
- Let users provide their own private files under `~/.hermes/private-assets/hermes-ani-agents/public/assets/agents/` or point `HERMES_ANI_PRIVATE_ASSETS_ROOT` at another directory.

Commands:

```bash
npm run check
npm audit --omit=dev
git init
git add .
git status --short --ignored
git commit -m "Initial open source release"
gh repo create Hermes_Ani_Agents --public --source . --push
```

If you intentionally want to publish demo media, remove or narrow the media rules in `.gitignore` and document the asset license clearly.
