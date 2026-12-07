# Include hidden entries through .NET and stream file contents rather than Compress-Archive's 2 GB path.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source = $env:ISLET_SRC
$output = $env:ISLET_OUT
try {
  if ([IO.Directory]::Exists($source)) {
    [IO.Compression.ZipFile]::CreateFromDirectory($source, $output, [IO.Compression.CompressionLevel]::Optimal, $true)
  } else {
    $stream = [IO.File]::Open($output, [IO.FileMode]::CreateNew)
    try {
      $archive = New-Object IO.Compression.ZipArchive($stream, [IO.Compression.ZipArchiveMode]::Create, $true)
      try { [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $source, [IO.Path]::GetFileName($source)) | Out-Null }
      finally { $archive.Dispose() }
    } finally { $stream.Dispose() }
  }
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
