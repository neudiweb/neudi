# Regresión MP — parte automatizable (sin browser).
# Corre la matriz de errores de mp-create-preference y chequeos de DB vía RPC.
# Uso:  pwsh -File tests\mp-e2e\run-regression.ps1
# Requiere: owner nneejjii1996@gmail.com (login abajo). El token MP NO se usa acá.
# Para los pasos de checkout/webhook/refund, seguir tests\mp-e2e\README.md.

$ErrorActionPreference = "Stop"
$key  = "sb_publishable_XZkjj4RQ5_lkKVlJZS9SYg_UCtp_TIT"
$base = "https://xqywzrdxqxawrpkwfpgw.supabase.co"
$biz  = "869211d7-88fb-4bf2-bedf-4f3d391b358b"   # Neudiweb
$pass = 0; $fail = 0

function Check($name, $cond, $detail) {
  if ($cond) { $script:pass++; Write-Host "  OK  $name" -ForegroundColor Green }
  else       { $script:fail++; Write-Host "  FAIL $name :: $detail" -ForegroundColor Red }
}

# --- login owner ---
$login = Invoke-RestMethod -Method Post -Uri "$base/auth/v1/token?grant_type=password" `
  -Headers @{ apikey = $key } -ContentType "application/json" `
  -Body (@{ email = "nneejjii1996@gmail.com"; password = "123123" } | ConvertTo-Json)
$h = @{ Authorization = "Bearer $($login.access_token)"; apikey = $key }

function Pref($body) {
  try {
    $r = Invoke-WebRequest -Method Post -Uri "$base/functions/v1/mp-create-preference" `
      -Headers $h -ContentType "application/json" -Body $body -UseBasicParsing
    return @{ status = $r.StatusCode; json = ($r.Content | ConvertFrom-Json) }
  } catch {
    $code = [int]$_.Exception.Response.StatusCode
    $text = $_.ErrorDetails.Message
    $json = $null
    try { $json = $text | ConvertFrom-Json } catch { $json = $text }
    return @{ status = $code; json = $json }
  }
}

Write-Host "`n== 1. Matriz de errores mp-create-preference ==" -ForegroundColor Cyan
# estos ids existen en el proyecto de test (README §IDs fijos)
$r = Pref '{"x": 1}';                                   Check "invalid_json 400"          ($r.status -eq 400) $r.status
$r = Pref (@{ scope = "deposit" } | ConvertTo-Json);    Check "missing_appointment_id 400" ($r.status -eq 400) $r.status
$r = Pref (@{ appointment_id = "00000000-0000-0000-0000-000000000000"; scope = "deposit" } | ConvertTo-Json); Check "not_found 404" ($r.status -eq 404) $r.status
$r = Pref (@{ appointment_id = "33a75e72-f446-470a-a5ac-9d7fffca893c"; scope = "todo" } | ConvertTo-Json);    Check "invalid_scope 400" ($r.status -eq 400) $r.status
# turno 33a75e72: seña pagada y CONFIRMED. Scope deposit debe ser rechazado
# (409 already_paid si sigue esperando seña; 400 invalid_status si ya CONFIRMED).
$r = Pref (@{ appointment_id = "33a75e72-f446-470a-a5ac-9d7fffca893c"; scope = "deposit" } | ConvertTo-Json); Check "seña pagada -> rechazada (400/409)" ($r.status -in 400,409) $r.status
$r = Pref (@{ appointment_id = "2f105c15-dd1c-4de2-b173-89401f8ca945"; scope = "deposit" } | ConvertTo-Json); Check "total pagado -> deposit 409" ($r.status -in 400,409) $r.status

Write-Host "`n== 2. RPC get_business_mp_status ==" -ForegroundColor Cyan
$rpc = Invoke-RestMethod -Method Post -Uri "$base/rest/v1/rpc/get_business_mp_status" -Headers $h `
  -ContentType "application/json" -Body (@{ p_business_id = $biz } | ConvertTo-Json)
Check "conectado" ($rpc.connected -eq $true) ($rpc | ConvertTo-Json -Compress)

Write-Host "`n== 3. mp-create-subscription (crea pref, no cobra) ==" -ForegroundColor Cyan
$sub = Invoke-RestMethod -Method Post -Uri "$base/functions/v1/mp-create-subscription" -Headers $h `
  -ContentType "application/json" -Body (@{ business_id = $biz; product_code = "agenda" } | ConvertTo-Json)
Check "pref creada"     ([bool]$sub.preference_id) ($sub | ConvertTo-Json -Compress)
Check "init_point"      ([bool]$sub.init_point) ""
Check "monto 29273"     ($sub.amount -eq 29273) $sub.amount

Write-Host "`n== Resumen: $pass OK / $fail FAIL ==" -ForegroundColor $(if ($fail -eq 0) { "Green" } else { "Red" })
if ($fail -gt 0) { exit 1 }