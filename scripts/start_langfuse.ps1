# Start Langfuse observability stack (Podman or Docker Compose).
# UI: http://localhost:3000  (admin@homenet.local / adminadmin)
#
# Add to project root .env when ready:
#   LANGFUSE_ENABLED=true
#   LANGFUSE_PUBLIC_KEY=pk-lf-homenet-local
#   LANGFUSE_SECRET_KEY=sk-lf-homenet-local-secret
#   LANGFUSE_HOST=http://localhost:3000

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$ComposeFile = Join-Path $Root "deploy\langfuse\compose.yml"

if (Get-Command podman -ErrorAction SilentlyContinue) {
    Write-Host "Starting Langfuse with Podman Compose..."
    podman compose -f $ComposeFile up -d
} elseif (Get-Command docker -ErrorAction SilentlyContinue) {
    Write-Host "Starting Langfuse with Docker Compose..."
    docker compose -f $ComposeFile up -d
} else {
    Write-Error "Neither podman nor docker found in PATH."
}

Write-Host ""
Write-Host "Langfuse UI: http://localhost:3000"
Write-Host "Login: admin@homenet.local / adminadmin"
Write-Host "API keys (pre-seeded): pk-lf-homenet-local / sk-lf-homenet-local-secret"
