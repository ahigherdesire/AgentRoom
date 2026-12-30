# Rasterize the app's SVG paths at each Windows icon size.
function Write-AgentRoomIcon([string]$Source, [string]$Target) {
    Add-Type -AssemblyName PresentationCore
    Add-Type -AssemblyName WindowsBase
    $svg = [xml](Get-Content -LiteralPath $Source -Raw)
    $converter = New-Object System.Windows.Media.BrushConverter
    $sizes = @(16, 20, 24, 32, 40, 48, 64, 128, 256)
    $parts = New-Object System.Collections.ArrayList
    foreach ($size in $sizes) {
        $visual = New-Object System.Windows.Media.DrawingVisual
        $dc = $visual.RenderOpen()
        $scale = $size / 40.0
        $dc.PushTransform([System.Windows.Media.ScaleTransform]::new($scale, $scale))
        foreach ($path in $svg.svg.path) {
            $pen = $null
            $fill = $null
            if ($path.HasAttribute('fill')) { $fill = $converter.ConvertFromInvariantString($path.fill) }
            if ($path.HasAttribute('stroke')) {
                $stroke = $converter.ConvertFromInvariantString($path.stroke)
                $pen = [System.Windows.Media.Pen]::new($stroke, [double]$path.'stroke-width')
                $pen.LineJoin = 'Round'
                $pen.StartLineCap = 'Round'
                $pen.EndLineCap = 'Round'
            }
            $dc.DrawGeometry($fill, $pen, [System.Windows.Media.Geometry]::Parse($path.d))
        }
        $dc.Pop()
        $dc.Close()
        $image = [System.Windows.Media.Imaging.RenderTargetBitmap]::new($size, $size, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
        $image.Render($visual)
        $encoder = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
        $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($image))
        $stream = New-Object System.IO.MemoryStream
        $encoder.Save($stream)
        [void]$parts.Add($stream.ToArray())
        $stream.Dispose()
    }
    $writer = [System.IO.BinaryWriter]::new([System.IO.File]::Create($Target))
    try {
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]$sizes.Count)
        $offset = 6 + 16 * $sizes.Count
        for ($i = 0; $i -lt $sizes.Count; $i++) {
            $writer.Write([byte]($sizes[$i] % 256))
            $writer.Write([byte]($sizes[$i] % 256))
            $writer.Write([uint16]0)
            $writer.Write([uint16]1)
            $writer.Write([uint16]32)
            $writer.Write([int]$parts[$i].Length)
            $writer.Write([int]$offset)
            $offset += $parts[$i].Length
        }
        foreach ($part in $parts) { $writer.Write([byte[]]$part) }
    } finally { $writer.Dispose() }
}
