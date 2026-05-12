# GController

Phone-to-PC remote controller over WebSocket with pairing code auth.

## What changed

- Realistic steering wheel behavior:
  - Grip-relative wheel control (no drift accumulation)
  - Spring return toward center
  - Progressive steering output (light angles pulse, deep angles hold)
- Input optimizations:
  - Less touch allocation churn in move handlers
  - Scroll batching per animation frame
  - Key hold/release deduplication helpers
- Server/runtime improvements:
  - `PORT` and `HOST` env support for deployment
  - `/healthz` endpoint for health checks
  - Cached `index.html` reads for faster repeated requests
  - Heartbeat timeout now enforced with last-pong tracking

## Run

```powershell
npm install
npm start
```

Open from phone:

```text
http://<your-pc-ip>:3000
```

## Deploy on Windows (recommended)

This app must run on the Windows PC you want to control, because it injects mouse/keyboard input through `input.ps1` and `user32.dll`.

### Option 1: One-command PM2 deploy

```powershell
npm run deploy:service
```

### Option 2: Manual PM2 deploy

```powershell
npm install --omit=dev
npm install -g pm2
npm run deploy:pm2
```

Then verify:

```powershell
pm2 status
npm run health
```

## Environment variables

- `PORT` (default `3000`)
- `HOST` (default `0.0.0.0`)

## Useful commands

```powershell
pm2 logs gcontroller
pm2 restart gcontroller
pm2 stop gcontroller
```
