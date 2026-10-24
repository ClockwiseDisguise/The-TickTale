$ErrorActionPreference = 'Continue'
$base = 'http://localhost:8080/api'
$suffix = 4666

function Api([string]$method, [string]$path, $body, [string]$token) {
    $headers = @{}
    if ($token) { $headers['Authorization'] = "Bearer $token" }
    $json = $null
    if ($null -ne $body) { $json = $body | ConvertTo-Json -Compress }
    try {
        return Invoke-RestMethod -Uri "$base$path" -Method $method -Headers $headers -Body $json -ContentType 'application/json' -ErrorAction Stop
    } catch {
        $resp = $_.Exception.Response
        if ($null -eq $resp) { return @{ status = 0; body = $_.Exception.Message } }
        return @{ status = [int]$resp.StatusCode; body = $resp.Content.ReadAsStringAsync().Result }
    }
}

$a = Api 'POST' '/auth/login' @{ username = "visA$suffix"; password = 'Passw0rd!1' } $null
$b = Api 'POST' '/auth/login' @{ username = "visB$suffix"; password = 'Passw0rd!1' } $null
if ($a.data.token) { Write-Host 'reusing earlier accounts (registration duplicate)' }
else {
    $a = Api 'POST' '/auth/register' @{ username = "visA$suffix"; password = 'Passw0rd!1' } $null
    $b = Api 'POST' '/auth/register' @{ username = "visB$suffix"; password = 'Passw0rd!1' } $null
}
$ta = $a.data.token; $tb = $b.data.token; $aid = $a.data.userId
Write-Host "A=$aid B=$($b.data.userId)"

Write-Host '1. A GET visibility:'
(Api 'GET' '/user/profile/visibility' $null $ta).data | ConvertTo-Json -Compress

Write-Host '2. A PATCH visibility->PRIVATE:'
(Api 'PATCH' '/user/profile/visibility' @{ visibility = 'PRIVATE' } $ta) | ConvertTo-Json -Compress

Write-Host '3. A PATCH visibility->INVALID (expect 400):'
(Api 'PATCH' '/user/profile/visibility' @{ visibility = 'ALL' } $ta) | ConvertTo-Json -Compress

Write-Host '4. B views A while PRIVATE (expect 403):'
(Api 'GET' "/user/profile/$aid" $null $tb) | ConvertTo-Json -Compress

Write-Host '5. A views self while PRIVATE (expect ok):'
(Api 'GET' "/user/profile/$aid" $null $ta) | ConvertTo-Json -Compress

Write-Host '6. A PATCH visibility->FRIENDS, B views (expect 403, not friends):'
Api 'PATCH' '/user/profile/visibility' @{ visibility = 'FRIENDS' } $ta | Out-Null
(Api 'GET' "/user/profile/$aid" $null $tb) | ConvertTo-Json -Compress

Write-Host '7. A PATCH visibility->PUBLIC, B views (expect ok, relationship NONE, stats):'
Api 'PATCH' '/user/profile/visibility' @{ visibility = 'PUBLIC' } $ta | Out-Null
(Api 'GET' "/user/profile/$aid" $null $tb) | ConvertTo-Json -Compress

Write-Host '8. B views non-exist user (expect 404):'
(Api 'GET' '/user/profile/no-such-user-xyz' $null $tb) | ConvertTo-Json -Compress

Write-Host '9. no token (expect 401):'
(Api 'GET' '/user/profile/visibility' $null $null) | ConvertTo-Json -Compress
