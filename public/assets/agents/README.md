# Agent animation assets

This directory contains one bundled public demo character set and can also be extended with your own assets.

Included demo assets:

```text
public/assets/agents/
  sunny-chopper/
    idle-ui.webm
    thinking-ui.webm
    working-ui.webm
    error-ui.webm
    idle-poster.png
    thinking-poster.png
    working-poster.png
    error-poster.png
    asset-manifest.json
    ASSET_LICENSE.md
```

Hermes_Ani_Agents also serves optional generated/fan-art character media from a private asset root outside Git. Private assets override the bundled demo files when they use the same paths:

```text
~/.hermes/private-assets/hermes-ani-agents/public/assets/agents/
  sunny-lysop/
    idle-ui.webm
    thinking-ui.webm
    working-ui.webm
    error-ui.webm
    idle-poster.png
    thinking-poster.png
    working-poster.png
    error-poster.png
  sunny-zorro/
    ...
  sunny-chopper/
    ...
```

Set `HERMES_ANI_PRIVATE_ASSETS_ROOT` if your private assets live somewhere else. Legacy `HERMES_ROOM_PRIVATE_ASSETS_ROOT` is also accepted.

## Open-source note

The application code is MIT-licensed. The bundled `sunny-chopper` folder is the public demo asset set for this app and has its own notice in `sunny-chopper/ASSET_LICENSE.md`. Other character media may have separate rights. If your local assets are generated from or inspired by copyrighted characters, keep them out of the public repository unless you have the right to redistribute them.

If private assets are missing, the UI renders neutral fallback tiles instead of broken videos.
