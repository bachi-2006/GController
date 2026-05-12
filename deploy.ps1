$ErrorActionPreference = "Stop"

Write-Host "== GController deployment ==" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js is required. Install Node.js 18+ first."
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw "npm is required."
}

Write-Host "Installing production dependencies..." -ForegroundColor Yellow
npm install --omit=dev

if (-not (Get-Command pm2 -ErrorAction SilentlyContinue)) {
  Write-Host "Installing PM2 globally..." -ForegroundColor Yellow
  npm install -g pm2
}

Write-Host "Starting PM2 app..." -ForegroundColor Yellow
pm2 delete gcontroller 2>$null
pm2 start ecosystem.config.cjs --env production
pm2 save

Write-Host "Deployment complete." -ForegroundColor Green
Write-Host "Use 'pm2 status' to check process state." -ForegroundColor Green
Write-Host "Use 'pm2 logs gcontroller' to view logs." -ForegroundColor Green
