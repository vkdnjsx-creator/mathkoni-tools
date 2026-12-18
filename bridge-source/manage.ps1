param([ValidateSet('Install','Start','Key','Stop','Uninstall')][string]$Action='Install')
$ErrorActionPreference='Stop'
$root=Join-Path $env:LOCALAPPDATA 'MathkoniPdfBridge'
$keyFile=Join-Path $root 'pairing-key.txt'
$pidFile=Join-Path $root 'bridge.pid'
$bridge=Join-Path $root 'bridge.ps1'
$psExe=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$startup=[Environment]::GetFolderPath('Startup')
$linkPath=Join-Path $startup 'Mathkoni PDF Bridge.lnk'
$site='https://vkdnjsx-creator.github.io/mathkoni-tools/#tool=%2Ftools%2Fdocument-pdf.html'
$argLine='-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+$bridge+'"'
function Get-BridgeProcess {
    if (!(Test-Path -LiteralPath $pidFile)){return $null}
    $value=[IO.File]::ReadAllText($pidFile).Trim()
    if ($value -notmatch '^(\d+)\|(\d+)$'){return $null}
    $id=[int]$Matches[1]; $start=[long]$Matches[2]
    $p=Get-Process -Id $id -ErrorAction SilentlyContinue
    if (!$p -or $p.ProcessName -ne 'powershell' -or $p.StartTime.ToFileTimeUtc() -ne $start){return $null}
    # A PID can be reused. Check its start time and exact installed script path before stopping.
    $info=Get-CimInstance Win32_Process -Filter ("ProcessId="+$id) -ErrorAction SilentlyContinue
    if (!$info -or !$info.CommandLine -or $info.CommandLine.IndexOf(('-File "'+$bridge+'"'),[StringComparison]::OrdinalIgnoreCase) -lt 0){return $null}
    return $p
}
function Show-Key {
    if (!(Test-Path -LiteralPath $keyFile)){throw '아직 설치되지 않았습니다. install.cmd를 실행하세요.'}
    $key=[IO.File]::ReadAllText($keyFile).Trim()
    if ($key -cnotmatch '^[0-9a-f]{64}$'){throw '연동 키가 손상되었습니다. 제거 후 다시 설치하세요.'}
    Write-Host ''
    Write-Host 'PC 연동 키 (웹사이트의 PC 연동 키 칸에만 붙여넣으세요.)' -ForegroundColor Cyan
    Write-Host $key -ForegroundColor Green
    try { Set-Clipboard -Value $key; Write-Host '클립보드에 복사했습니다. 다른 사람과 공유하지 마세요.' } catch { Write-Host '위 키를 직접 복사해 주세요.' }
}
function Start-Bridge {
    if (!(Test-Path -LiteralPath $bridge)){throw '먼저 install.cmd를 실행하세요.'}
    if (Get-BridgeProcess){Write-Host 'PC 연동 도우미가 이미 실행 중입니다.'; return}
    $p=Start-Process -FilePath $psExe -ArgumentList $argLine -WindowStyle Hidden -PassThru
    for ($i=0;$i -lt 30;$i++){
        Start-Sleep -Milliseconds 200
        if ($p.HasExited){throw '연동 도우미가 바로 종료되었습니다. 다른 PC 사용자 도우미, 포트 49371 충돌, 학교 보안 정책을 확인하세요.'}
        if (Get-BridgeProcess){Write-Host 'PC 연동 도우미 시작 완료.' -ForegroundColor Green;return}
    }
    throw '도우미 시작을 확인하지 못했습니다. 학교 PC 실행 정책을 확인하세요.'
}
if ($Action -eq 'Install'){
    Write-Host 'mathkoni 교사업무지원 - 문서 PDF 연동 도우미 v2 (한글 창 숨김)' -ForegroundColor Cyan
    Write-Host '현재 Windows 사용자에만 설치됩니다. Windows 로그인 시 백그라운드에서 시작하며 127.0.0.1 주소만 사용합니다.'
    Write-Host '관리자 권한은 필요하지 않습니다. 한컴오피스(HWP/HWPX) 및 LibreOffice(ODT)는 별도로 설치되어 있어야 합니다.'
    Write-Host '학교에서 허용하는 PC에서만 설치하세요. 실행 정책은 이 PowerShell 프로세스에만 적용되며 조직 정책을 수정하지 않습니다.'
    if ((Read-Host '설치 및 로그인 시 자동 시작을 허용하시겠습니까? (Y/N)') -notmatch '^[Yy]$'){exit 0}
    if (Get-BridgeProcess) {
        Write-Host '이미 설치되어 실행 중입니다. 업데이트가 필요하면 문서 변환을 모두 끝내고 stop.cmd 실행 후 다시 설치하세요.'
        Show-Key
        Start-Process $site
        exit 0
    }
    [void][IO.Directory]::CreateDirectory($root)
    foreach($file in @('bridge.ps1','convert-worker.ps1','document-format.ps1','manage.ps1','diagnose.ps1')){
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination (Join-Path $root $file) -Force
    }
    if (!(Test-Path -LiteralPath $keyFile)){
        $random=New-Object byte[] 32
        $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
        try {$rng.GetBytes($random)} finally {$rng.Dispose()}
        $key=([BitConverter]::ToString($random)).Replace('-','').ToLowerInvariant()
        [IO.File]::WriteAllText($keyFile,$key,(New-Object Text.UTF8Encoding($false)))
    }
    [void][IO.Directory]::CreateDirectory($startup)
    $shell=New-Object -ComObject WScript.Shell
    $shortcut=$shell.CreateShortcut($linkPath)
    $shortcut.TargetPath=$psExe
    $shortcut.Arguments=$argLine
    $shortcut.WorkingDirectory=$root
    $shortcut.Description='Local-only mathkoni PDF conversion helper'
    $shortcut.Save()
    Start-Bridge
    Show-Key
    Write-Host '열린 사이트에서 PC 연동 키를 붙여넣고 연결을 확인하세요.'
    Start-Process $site
} elseif ($Action -eq 'Start'){
    Start-Bridge
} elseif ($Action -eq 'Key'){
    Show-Key
} elseif ($Action -in @('Stop','Uninstall')){
    Write-Host '모든 PDF 변환이 끝나고 한글 문서가 닫혔는지 확인하세요.'
    if ((Read-Host '도우미를 중지하시겠습니까? (Y/N)') -notmatch '^[Yy]$'){exit 0}
    $p=Get-BridgeProcess
    if ($p) {Stop-Process -Id $p.Id -Force; [void]$p.WaitForExit(5000)}
    else {Write-Host '실행 중인 도우미 프로세스를 확인하지 못했습니다. 다른 프로세스는 종료하지 않습니다.'}
    if (Test-Path -LiteralPath $pidFile){Remove-Item -LiteralPath $pidFile -Force}
    if ($Action -eq 'Uninstall'){
        if (Test-Path -LiteralPath $linkPath){Remove-Item -LiteralPath $linkPath -Force}
        foreach($file in @('bridge.ps1','convert-worker.ps1','document-format.ps1','manage.ps1','diagnose.ps1','pairing-key.txt')){
            $target=Join-Path $root $file
            if(Test-Path -LiteralPath $target){Remove-Item -LiteralPath $target -Force}
        }
        Write-Host '설치 파일, 연동 키 및 자동 시작을 제거했습니다. 웹사이트에서 연결 해제를 누르세요.' -ForegroundColor Green
    }else{
        Write-Host '도우미를 중지했습니다. start.cmd 또는 다음 Windows 로그인 시 다시 시작할 수 있습니다.'
    }
}
