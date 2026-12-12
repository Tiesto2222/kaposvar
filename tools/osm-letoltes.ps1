# OSM-adat előzetes letöltése a data\ mappába (Windows PowerShell)
# Használat: a projekt gyökérmappájában jobb klikk → "Megnyitás terminálban", majd:
#   powershell -ExecutionPolicy Bypass -File tools\osm-letoltes.ps1
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
New-Item -ItemType Directory -Force -Path data | Out-Null
$query = Get-Content -Raw -Encoding UTF8 "tools\kaposvar.overpassql"
$body  = "data=" + [System.Uri]::EscapeDataString($query)
Write-Host "Letöltés az Overpass API-ról (1-3 perc)..."
Invoke-WebRequest -Uri "https://overpass-api.de/api/interpreter" -Method Post `
  -ContentType "application/x-www-form-urlencoded" -Body $body `
  -OutFile "data\kaposvar-osm.json" -TimeoutSec 300
$size = [math]::Round((Get-Item "data\kaposvar-osm.json").Length / 1MB, 1)
Write-Host "Kész: data\kaposvar-osm.json ($size MB)"
