# Inspect file structure; never edit the supplied source document.
function Get-HancomInput([string]$SourcePath, [string]$WorkFolder) {
    $signature = New-Object byte[] 8
    $stream = [IO.File]::OpenRead($SourcePath)
    try { $read = $stream.Read($signature,0,8) } finally { $stream.Dispose() }
    if ($read -lt 4) { throw '문서가 너무 짧거나 비어 있습니다.' }
    $format = 'HWP'
    if ($signature[0] -eq 0x50 -and $signature[1] -eq 0x4b -and $signature[2] -eq 3 -and $signature[3] -eq 4) {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $archive = $null
        try {
            $archive = [IO.Compression.ZipFile]::OpenRead($SourcePath)
            $mime = $archive.GetEntry('mimetype')
            $isHwpx = $false
            if ($mime -and $mime.Length -le 256) {
                $reader = New-Object IO.StreamReader($mime.Open())
                try { $isHwpx = ($reader.ReadToEnd().Trim() -eq 'application/hwp+zip') } finally { $reader.Dispose() }
            }
            if (!$isHwpx -and $archive.GetEntry('Contents/content.hpf') -and $archive.GetEntry('Contents/header.xml') -and $archive.GetEntry('Contents/section0.xml')) { $isHwpx=$true }
            if (!$isHwpx) { throw 'HWPX 본문을 찾지 못했습니다. 일반 ZIP 또는 다른 형식일 수 있습니다.' }
            $format='HWPX'
        } catch { throw ('문서 내부 형식 확인 실패: '+$_.Exception.Message) }
        finally { if($archive){$archive.Dispose()} }
    } elseif ($read -ge 8 -and [BitConverter]::ToString($signature) -eq 'D0-CF-11-E0-A1-B1-1A-E1') {
        $format='HWP'
    }
    $extension='.'+$format.ToLowerInvariant()
    $effectivePath=$SourcePath
    $changed=[IO.Path]::GetExtension($SourcePath) -ine $extension
    if($changed) {
        $effectivePath=Join-Path $WorkFolder ('detected_source'+$extension)
        [IO.File]::Copy($SourcePath,$effectivePath,$true)
    }
    return [PSCustomObject]@{ Path=$effectivePath; Format=$format; CorrectedExtension=$changed }
}
