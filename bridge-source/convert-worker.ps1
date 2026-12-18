param([Parameter(Mandatory=$true)][ValidateSet('hwp','hwpx','odt')][string]$Extension,
[Parameter(Mandatory=$true)][string]$WorkFolder,
[switch]$ShowHancomWindow)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
. (Join-Path $PSScriptRoot 'document-format.ps1')
function Set-HancomWindowVisibility([object]$Hwp, [bool]$Show) {
    try {
        $windows = $Hwp.XHwpWindows
        for($i=0; $i -lt $windows.Count; $i++) { $windows.Item($i).Visible = $Show }
    } catch {
        try { $Hwp.XHwpWindows.Item(0).Visible = $Show } catch {}
    }
}
function Find-LibreOffice {
    $candidates = @()
    foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if ($base) { $candidates += (Join-Path $base 'LibreOffice\program\soffice.com'); $candidates += (Join-Path $base 'LibreOffice\program\soffice.exe') }
    }
    $cmd = Get-Command soffice.com -ErrorAction SilentlyContinue
    if($cmd){ $candidates += $cmd.Source }
    $cmd = Get-Command soffice.exe -ErrorAction SilentlyContinue
    if($cmd){ $candidates += $cmd.Source }
    $cmd = Get-Command soffice -ErrorAction SilentlyContinue
    if($cmd){ $candidates += $cmd.Source }
    foreach($p in $candidates){if(Test-Path -LiteralPath $p){return $p}}
    return $null
}
function Convert-Native([string]$ext, [string]$folder) {
    $inputFile = Join-Path $folder ("source."+$ext)
    $output = Join-Path $folder 'source.pdf'
    if ($ext -in @('hwp','hwpx')) {
        $hwp = $null
        $detected = Get-HancomInput $inputFile $folder
        try {
            $hwp = New-Object -ComObject HWPFrame.HwpObject -ErrorAction Stop
            Set-HancomWindowVisibility $hwp ([bool]$ShowHancomWindow)
            # Do not disable Hancom's security prompts or install security modules.
            # Temporary source copy only; original is never opened for modification.
            # Empty format asks Hancom to inspect the document, rather than trusting its suffix.
            $opened = $hwp.Open($detected.Path, '', '')
            if ($opened -eq $false) {
                $opened = $hwp.Open($detected.Path, $detected.Format, '')
            }
            if ($opened -eq $false) { throw ('한글에서 문서를 열지 못했습니다. 감지 형식: '+$detected.Format+'. 한글에서 직접 열리는지와 보안 확인창을 확인하세요.') }
            # Opening a document can create a new window; apply the selected visibility again.
            Set-HancomWindowVisibility $hwp ([bool]$ShowHancomWindow)
            $saved = $hwp.SaveAs($output, 'PDF', '')
            if ($saved -eq $false) { throw '한글의 PDF 저장이 실패했습니다. 한글 버전과 PDF 출력 상태를 확인하세요.' }
        } catch { throw ('한컴오피스 PDF 출력 실패: ' + $_.Exception.Message + '') }
        finally {
            if ($null -ne $hwp) {
                try { $hwp.Quit() | Out-Null } catch {}
                try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($hwp) } catch {}
            }
        }
    } elseif ($ext -eq 'odt') {
        $lo = Find-LibreOffice
        if (!$lo) { throw 'LibreOffice Writer가 설치되어 있지 않습니다. 원본 인쇄 PDF를 연결하거나 LibreOffice를 설치하세요.' }
        $profile = Join-Path $folder 'lo-profile'
        $profileUri = [Uri]::new(($profile + [IO.Path]::DirectorySeparatorChar), [UriKind]::Absolute).AbsoluteUri
        $loArgs = @("-env:UserInstallation=$profileUri", '--headless', '--nologo', '--nodefault', '--nofirststartwizard', '--convert-to', 'pdf:writer_pdf_Export', '--outdir', $folder, $inputFile)
        & $lo @loArgs | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "LibreOffice PDF 출력 실패 (코드 $LASTEXITCODE)" }
    } else { throw '지원되지 않는 형식입니다.' }
    if (!(Test-Path -LiteralPath $output)) { throw 'PDF가 생성되지 않았습니다. 문서 프로그램의 확인창, 설치 상태를 확인하세요.' }
    $bytes = [IO.File]::ReadAllBytes($output)
    if($bytes.Length -lt 5 -or [Text.Encoding]::ASCII.GetString($bytes,0,5) -ne '%PDF-') { throw '생성된 PDF가 올바른 파일이 아닙니다.' }
    return ,$bytes
}

try {
    [void](Convert-Native $Extension $WorkFolder)
    exit 0
} catch {
    [IO.File]::WriteAllText((Join-Path $WorkFolder 'error.txt'), $_.Exception.Message, (New-Object Text.UTF8Encoding($false)))
    exit 1
}
