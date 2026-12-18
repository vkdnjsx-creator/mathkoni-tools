$ErrorActionPreference='Stop'
$TimeoutSeconds=180
Add-Type -AssemblyName System.Windows.Forms
$dialog=New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title='실제 출력 검증할 원본 문서 1개 선택'
$dialog.Filter='문서 파일 (*.hwp;*.hwpx;*.odt)|*.hwp;*.hwpx;*.odt'
if($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK){exit 0}
$selected=$dialog.FileName
$extension=[IO.Path]::GetExtension($selected).TrimStart('.').ToLowerInvariant()
$destination=Join-Path $PSScriptRoot ('diagnostic_'+[DateTime]::Now.ToString('yyyyMMdd_HHmmss')+'_'+[Guid]::NewGuid().ToString('N').Substring(0,6))
[void][IO.Directory]::CreateDirectory($destination)
Copy-Item -LiteralPath $selected -Destination (Join-Path $destination ('source.'+$extension))
function Convert-Native([string]$ext, [string]$folder) {
    $worker = Join-Path $PSScriptRoot 'convert-worker.ps1'
    $isWindowsHost = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT
    $psExe = if ($PSVersionTable.PSEdition -eq 'Desktop') { Join-Path $PSHOME 'powershell.exe' } else { (Get-Process -Id $PID).Path }
    # Base64 passes Unicode paths without Windows command-line quoting issues.
    $safeWorker = $worker.Replace("'", "''")
    $safeFolder = $folder.Replace("'", "''")
    $code = "& '$safeWorker' -Extension '$ext' -WorkFolder '$safeFolder'"
    $code += ' -ShowHancomWindow'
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

try {
 Write-Host '실제 문서 프로그램으로 출력 검증 중입니다. 한글 보안 확인창이 뜨면 요청한 문서인지 확인한 후 승인하세요.'
 [byte[]]$pdf=Convert-Native $extension $destination
 [IO.File]::WriteAllText((Join-Path $destination 'result.txt'),('PASS: 원본 프로그램이 PDF를 생성했습니다. 원본과 쪽 수, 표, 그림은 직접 비교하세요.'+[Environment]::NewLine+'Bytes: '+$pdf.Length),[Text.Encoding]::UTF8)
 Write-Host 'PASS - PDF 출력 성공. 결과 폴더의 source.pdf를 원본과 비교하세요.' -ForegroundColor Green
} catch {
 [IO.File]::WriteAllText((Join-Path $destination 'result.txt'),('FAIL: '+$_.Exception.Message),[Text.Encoding]::UTF8)
 Write-Host ('FAIL - '+$_.Exception.Message) -ForegroundColor Yellow
} finally {
 # The uploaded source is a temporary copy. Keep the result PDF and diagnostic logs only.
 Remove-Item -LiteralPath (Join-Path $destination ('source.'+$extension)) -Force -ErrorAction SilentlyContinue
 Get-ChildItem -LiteralPath $destination -Filter 'detected_source.*' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
 Start-Process explorer.exe -ArgumentList ('"'+$destination+'"')
}
