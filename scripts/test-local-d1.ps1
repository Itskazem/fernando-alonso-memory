$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $root
$baseUrl = "http://127.0.0.1:8797"
$logDirectory = Join-Path $root ".wrangler"
$stdoutPath = Join-Path $logDirectory "local-d1-test.stdout.log"
$stderrPath = Join-Path $logDirectory "local-d1-test.stderr.log"
$queryErrorPath = Join-Path $logDirectory "local-d1-test-query.stderr.log"
$serverProcess = $null
$memoryId = $null
$token = $null
$results = [System.Collections.Generic.List[string]]::new()

try {
	if (-not (Test-Path -LiteralPath ".dev.vars")) { throw "The existing .dev.vars file is required for the local API test." }
	$tokenLine = Get-Content -LiteralPath ".dev.vars" | Where-Object { $_ -match '^API_TOKEN=' } | Select-Object -First 1
	if (-not $tokenLine) { throw "API_TOKEN is missing from the existing .dev.vars file." }
	$token = $tokenLine.Substring("API_TOKEN=".Length)
	if ([string]::IsNullOrWhiteSpace($token)) { throw "API_TOKEN is empty in the existing .dev.vars file." }

	$node = (Get-Command node.exe -ErrorAction Stop).Source
	$wranglerScript = Join-Path $root "node_modules/wrangler/bin/wrangler.js"
	$serverProcess = Start-Process -FilePath $node -ArgumentList @($wranglerScript, "dev", "--config", "wrangler.jsonc", "--port", "8797", "--ip", "127.0.0.1") -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdoutPath -RedirectStandardError $stderrPath

	$ready = $false
	for ($attempt = 0; $attempt -lt 40; $attempt++) {
		if ($serverProcess.HasExited) { throw "Local Worker stopped before becoming ready. Check .wrangler/local-d1-test.stderr.log." }
		try {
			$health = Invoke-RestMethod -Uri "$baseUrl/health" -Method Get -TimeoutSec 2
			if ($health.status -eq "ok" -and $health.database -eq "connected") { $ready = $true; break }
		} catch { Start-Sleep -Milliseconds 500 }
	}
	if (-not $ready) { throw "Local Worker did not report a connected D1 database. Check .wrangler/local-d1-test.stderr.log." }
	$results.Add("GET /health with local D1: passed")

	$unauthenticatedStatus = 0
	try {
		Invoke-RestMethod -Uri "$baseUrl/v1/memories" -Method Get -TimeoutSec 5 | Out-Null
	} catch {
		if ($_.Exception.Response) { $unauthenticatedStatus = [int]$_.Exception.Response.StatusCode }
		else { throw }
	}
	if ($unauthenticatedStatus -ne 401) { throw "Unauthenticated memory listing was not rejected with HTTP 401." }
	$results.Add("Unauthenticated request rejection: passed")

	$headers = @{ Authorization = "Bearer $token" }
	$suffix = [guid]::NewGuid().ToString("N")
	$createBody = @{ category = "knowledge"; title = "local-d1-test-$suffix"; content = "temporary local database integration fixture"; source = "local-d1-test" } | ConvertTo-Json -Compress
	$created = Invoke-RestMethod -Uri "$baseUrl/v1/memories" -Method Post -Headers $headers -ContentType "application/json" -Body $createBody -TimeoutSec 10
	$memoryId = [string]$created.data.id
	if ($created.data.status -ne "active" -or $created.data.source -ne "local-d1-test") { throw "Create did not return the expected active memory." }
	$results.Add("POST create against local D1: passed")

	$read = Invoke-RestMethod -Uri "$baseUrl/v1/memories/$memoryId" -Method Get -Headers $headers -TimeoutSec 10
	if ($read.data.title -ne "local-d1-test-$suffix") { throw "Get did not return the created memory." }
	$list = Invoke-RestMethod -Uri "$baseUrl/v1/memories?q=$suffix&category=knowledge&status=active&limit=5&offset=0" -Method Get -Headers $headers -TimeoutSec 10
	if (-not ($list.data | Where-Object { $_.id -eq $memoryId })) { throw "Search/filter did not return the created memory." }
	$results.Add("GET one, text search, filtering, and pagination against local D1: passed")

	$updated = Invoke-RestMethod -Uri "$baseUrl/v1/memories/$memoryId" -Method Patch -Headers $headers -ContentType "application/json" -Body (@{ title = "updated-$suffix" } | ConvertTo-Json -Compress) -TimeoutSec 10
	if ($updated.data.title -ne "updated-$suffix") { throw "Patch did not update the memory." }
	$archived = Invoke-RestMethod -Uri "$baseUrl/v1/memories/$memoryId/archive" -Method Post -Headers $headers -TimeoutSec 10
	if ($archived.data.status -ne "archived") { throw "Archive did not set archived status." }
	$results.Add("PATCH and archive against local D1: passed")

	$auditRaw = (& $node $wranglerScript d1 execute ai-shared-memory --local --json --command "SELECT action FROM audit_log WHERE memory_id = '$memoryId' ORDER BY created_at" 2> $queryErrorPath) -join "`n"
	if ($LASTEXITCODE -ne 0) { throw "Could not query the local audit log." }
	$auditJson = ConvertTo-Json -InputObject (ConvertFrom-Json -InputObject $auditRaw) -Depth 10 -Compress
	if ($auditJson -notmatch 'create' -or $auditJson -notmatch 'update' -or $auditJson -notmatch 'archive') { throw "Expected create, update, and archive audit entries were not present in local D1." }
	$results.Add("D1 audit log records create, update, and archive: passed")
}
finally {
	$cleanupFailed = $false
	if ($memoryId) {
		$sql = "DELETE FROM audit_log WHERE memory_id = '$memoryId'; DELETE FROM memories WHERE id = '$memoryId';"
		& $node $wranglerScript d1 execute ai-shared-memory --local --command $sql 2> $queryErrorPath | Out-Null
		if ($LASTEXITCODE -ne 0) { $cleanupFailed = $true }
	}
	if ($serverProcess -and -not $serverProcess.HasExited) { Stop-Process -Id $serverProcess.Id -Force }
	$token = $null
	if ($cleanupFailed) { throw "The local D1 test fixture could not be cleaned up." }
}

$results | ForEach-Object { Write-Output $_ }
