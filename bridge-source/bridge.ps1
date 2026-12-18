param([ValidateRange(5,900)][int]$TimeoutSeconds=180)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = $PSScriptRoot
# Only the installed user's browser, after explicit pairing, may send conversion requests.
$siteOrigin = 'https://vkdnjsx-creator.github.io'
$port = 49371
$keyPath = Join-Path $root 'pairing-key.txt'
$key = [IO.File]::ReadAllText($keyPath).Trim()
if ($key -cnotmatch '^[0-9a-f]{64}$') { throw 'Invalid pairing key. Run install.cmd.' }
$utf8 = New-Object System.Text.UTF8Encoding($false)
$CORSEnabled = $false
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,$port)
$listener.Server.ExclusiveAddressUse = $true
$listener.Start()
$pidFile = Join-Path $root 'bridge.pid'
$identity = ('{0}|{1}' -f $PID, (Get-Process -Id $PID).StartTime.ToFileTimeUtc())
[IO.File]::WriteAllText($pidFile,$identity,$utf8)

function Test-Key([string]$candidate) {
    if ($candidate -cnotmatch '^[0-9a-f]{64}$') { return $false }
    # Compare every character before deciding, with no early return on mismatch.
    $difference = 0
    for ($i=0;$i -lt 64;$i++) { $difference = $difference -bor (([int][char]$candidate[$i]) -bxor ([int][char]$key[$i])) }
    return ($difference -eq 0)
}
function Send-Response($stream, [int]$code, [string]$type, [byte[]]$bytes) {
    $reason = switch ($code) { 200 {'OK'} 204 {'No Content'} 400 {'Bad Request'} 403 {'Forbidden'} 404 {'Not Found'} 413 {'Payload Too Large'} 500 {'Conversion Failed'} default {'Error'} }
    $cors = if ($CORSEnabled) {
        "Access-Control-Allow-Origin: $siteOrigin`r`nVary: Origin`r`n"
    } else { '' }
    if ($code -eq 204 -and $CORSEnabled) {
        $cors += "Access-Control-Allow-Methods: GET, POST, OPTIONS`r`nAccess-Control-Allow-Headers: X-Mathkoni-Key, Content-Type`r`nAccess-Control-Allow-Private-Network: true`r`nAccess-Control-Max-Age: 120`r`n"
    }
    $h = "HTTP/1.1 $code $reason`r`nContent-Type: $type`r`nContent-Length: $($bytes.Length)`r`nConnection: close`r`nCache-Control: no-store`r`nX-Content-Type-Options: nosniff`r`nReferrer-Policy: no-referrer`r`nCross-Origin-Resource-Policy: cross-origin`r`n$cors`r`n"
    $head = [Text.Encoding]::ASCII.GetBytes($h)
    $stream.Write($head,0,$head.Length)
    if ($bytes.Length) { $stream.Write($bytes,0,$bytes.Length) }
    $stream.Flush()
}
function Send-Text($stream, [int]$code, [string]$msg) {
    Send-Response $stream $code 'text/plain; charset=utf-8' ($utf8.GetBytes($msg))
}
function Convert-Native([string]$ext, [string]$folder, [switch]$ShowHancomWindow) {
    $worker = Join-Path $PSScriptRoot 'convert-worker.ps1'
    $isWindowsHost = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT
    $psExe = if ($PSVersionTable.PSEdition -eq 'Desktop') { Join-Path $PSHOME 'powershell.exe' } else { (Get-Process -Id $PID).Path }
    # Base64 passes Unicode paths without Windows command-line quoting issues.
    $safeWorker = $worker.Replace("'", "''")
    $safeFolder = $folder.Replace("'", "''")
    $code = "& '$safeWorker' -Extension '$ext' -WorkFolder '$safeFolder'"
    if ($ShowHancomWindow) { $code += ' -ShowHancomWindow' }
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($code))
    $workerArgs = @('-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand',$encoded)
    if ($isWindowsHost) { $workerArgs = @('-STA') + $workerArgs }
    $startOptions = @{ FilePath=$psExe; ArgumentList=$workerArgs; PassThru=$true;
        RedirectStandardOutput=(Join-Path $folder 'worker-out.log'); RedirectStandardError=(Join-Path $folder 'worker-error.log') }
    if ($isWindowsHost) { $startOptions.WindowStyle = 'Hidden' }
    $proc = Start-Process @startOptions
    $workerHandle = $proc.Handle
    try {
        if (!$proc.WaitForExit($TimeoutSeconds * 1000)) {
            # Stop only this converter worker and its children, not other office sessions.
            if ($isWindowsHost) {
                $taskkill = Join-Path $env:SystemRoot 'System32\taskkill.exe'
                & $taskkill /PID $proc.Id /T /F | Out-Null
            } else { $proc.Kill($true) }
            [void]$proc.WaitForExit(5000)
            throw '문서 출력 대기 시간을 초과했습니다. 한글 보안 확인창 또는 문서 프로그램 상태를 확인한 뒤 다시 시도하세요. 열린 자동화 한글 창이 남아 있으면 직접 닫아 주세요.'
        }
        if ($proc.ExitCode -ne 0) {
            $errorFile = Join-Path $folder 'error.txt'
            if (Test-Path -LiteralPath $errorFile) { throw ([IO.File]::ReadAllText($errorFile, [Text.Encoding]::UTF8)) }
            throw '문서 변환 도우미 실행 실패. PC의 PowerShell 및 오피스 자동화 허용 상태를 확인하세요.'
        }
        $output = Join-Path $folder 'source.pdf'
        if (!(Test-Path -LiteralPath $output)) { throw 'PDF 출력 파일이 없습니다.' }
        [byte[]]$bytes = [IO.File]::ReadAllBytes($output)
        if($bytes.Length -lt 5 -or [Text.Encoding]::ASCII.GetString($bytes,0,5) -ne '%PDF-') { throw '출력 파일이 올바른 PDF가 아닙니다.' }
        return ,$bytes
    } finally { $proc.Dispose() }
}
Write-Host 'Mathkoni PDF bridge is ready on this PC.'
try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        $stream = $null
        $folder = $null
        $CORSEnabled = $false
        try {
            $client.ReceiveTimeout=10000; $client.SendTimeout=30000
            # Browsers may open idle speculative connections before actual requests.
            $idleWatch = [Diagnostics.Stopwatch]::StartNew()
            while ($client.Available -eq 0 -and $idleWatch.ElapsedMilliseconds -lt 500) { Start-Sleep -Milliseconds 20 }
            if ($client.Available -eq 0) { continue }
            $stream = $client.GetStream()
            # Read only the headers, leaving body untouched.
            $buf = New-Object 'System.Collections.Generic.List[byte]'
            while ($buf.Count -lt 32768) {
                $b = $stream.ReadByte()
                if($b -lt 0){throw 'Disconnected'}
                $buf.Add([byte]$b)
                $n=$buf.Count
                if($n -ge 4 -and $buf[$n-4] -eq 13 -and $buf[$n-3] -eq 10 -and $buf[$n-2] -eq 13 -and $buf[$n-1] -eq 10){break}
            }
            if ($buf.Count -ge 32768) { Send-Text $stream 400 'Header too large'; continue }
            $lines = [Text.Encoding]::ASCII.GetString($buf.ToArray()) -split "`r`n"
            $request = $lines[0] -split ' '
            if($request.Length -ne 3 -or $request[2] -notin @('HTTP/1.1','HTTP/1.0')){Send-Text $stream 400 'Invalid request';continue}
            $method=$request[0];$path=$request[1];$headers=@{}
            foreach($line in $lines[1..($lines.Length-1)]) {
                if ($line -match '^([^:]+):\s*(.*)$') {
                    $name = $Matches[1].Trim().ToLowerInvariant()
                    if ($headers.ContainsKey($name)) { throw 'Duplicate header' }
                    $headers[$name] = $Matches[2].Trim()
                }
            }
            if ($headers['host'] -cne "127.0.0.1:$port") { Send-Text $stream 403 'Invalid host'; continue }
            if ($headers['origin'] -cne $siteOrigin) { Send-Text $stream 403 'Invalid origin'; continue }
            $CORSEnabled = $true
            $isHealth = $path -ceq '/health'
            $isConvert = $path -cmatch '^/convert/(hwp|hwpx|odt)(/visible)?$'
            $ext = if ($isConvert) { $Matches[1] } else { '' }
            $showHancomWindow = $isConvert -and ($ext -in @('hwp','hwpx')) -and ($Matches[2] -ceq '/visible')
            if (!$isHealth -and !$isConvert) { Send-Text $stream 404 'Not found'; continue }
            if ($method -ceq 'OPTIONS') {
                $expected = if ($isHealth) { 'GET' } else { 'POST' }
                if ($headers['access-control-request-method'] -cne $expected) { Send-Text $stream 403 'Invalid preflight'; continue }
                $requested = @($headers['access-control-request-headers'] -split ',' | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
                if ('x-mathkoni-key' -notin $requested -or @($requested | Where-Object { $_ -notin @('x-mathkoni-key','content-type') }).Count -gt 0) {
                    Send-Text $stream 403 'Invalid preflight headers'; continue
                }
                Send-Text $stream 204 ''; continue
            }
            if (!(Test-Key $headers['x-mathkoni-key'])) { Send-Text $stream 403 'Invalid pairing key'; continue }
            if ($isHealth -and $method -ceq 'GET') {
                Send-Text $stream 200 'mathkoni-pdf-bridge-v2'; continue
            }
            if (!$isConvert -or $method -cne 'POST') { Send-Text $stream 404 'Not found'; continue }
            if ($headers['content-type'] -cne 'application/octet-stream' -or $headers.ContainsKey('transfer-encoding')) {
                Send-Text $stream 403 'Invalid conversion request'; continue
            }
            [long]$length=0
            if(![long]::TryParse($headers['content-length'],[ref]$length) -or $length -le 0){Send-Text $stream 400 'Invalid file';continue}
            if($length -gt 209715200){Send-Text $stream 413 '최대 200MB 문서까지 지원합니다.';continue}
            $folder=Join-Path ([IO.Path]::GetTempPath()) ('MathkoniPdf_'+[Guid]::NewGuid().ToString('N'))
            [void][IO.Directory]::CreateDirectory($folder)
            $source=Join-Path $folder ("source."+$ext)
            $fs=[IO.File]::Create($source)
            try{
                $remaining=$length;$data=New-Object byte[] 65536
                while($remaining -gt 0){$got=$stream.Read($data,0,[int][Math]::Min($remaining,$data.Length));if($got -le 0){throw 'File upload interrupted'};$fs.Write($data,0,$got);$remaining-=$got}
            }finally{$fs.Dispose()}
            Write-Host ("Converting " + $ext.ToUpperInvariant() + "...") -ForegroundColor Cyan
            [byte[]]$pdf=Convert-Native $ext $folder -ShowHancomWindow:$showHancomWindow
            Send-Response $stream 200 'application/pdf' $pdf
            Write-Host 'PDF output completed.' -ForegroundColor Green
        } catch {
            $message=$_.Exception.Message
            Write-Host $message -ForegroundColor Yellow
            if($null -ne $stream){try{Send-Text $stream 500 $message}catch{}}
        } finally {
            if($folder -and (Test-Path -LiteralPath $folder)){try{Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction Stop}catch{Write-Host "Temporary folder could not be removed: $folder" -ForegroundColor Yellow}}
            if($stream){$stream.Dispose()}
            $client.Close()
        }
    }
} finally {
    $listener.Stop()
    if ((Test-Path -LiteralPath $pidFile) -and ([IO.File]::ReadAllText($pidFile) -ceq $identity)) { Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue }
}
