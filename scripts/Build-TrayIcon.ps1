$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$destination = Join-Path $PSScriptRoot '..\src\ktv.ico'
$font = [Drawing.FontFamily]::new('Segoe UI Black')
$letters = [Drawing.Drawing2D.GraphicsPath]::new()
$letters.AddString('KTV', $font, 0, 128, [Drawing.PointF]::Empty, [Drawing.StringFormat]::GenericTypographic)
$bounds = $letters.GetBounds()
$ink = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#3530B7'))

function New-KtvImage([int]$size) {
    # Compress the capitals horizontally to keep the strokes clear at tray size.
    $canvas = $size * 4
    $bitmap = [Drawing.Bitmap]::new($canvas, $canvas)
    $g = [Drawing.Graphics]::FromImage($bitmap)
    $g.SmoothingMode = 'AntiAlias'
    $path = $letters.Clone()
    $matrix = [Drawing.Drawing2D.Matrix]::new()
    $matrix.Translate($canvas * .055, $canvas * .205)
    $matrix.Scale($canvas * .89 / $bounds.Width, $canvas * .56 / $bounds.Height)
    $matrix.Translate(-$bounds.Left, -$bounds.Top)
    $path.Transform($matrix)
    $edge = [Drawing.Pen]::new([Drawing.Color]::White, $canvas * .076)
    $shadow = [Drawing.Pen]::new([Drawing.Color]::FromArgb(205,10,8,46), $canvas * .10)
    $edge.LineJoin = $shadow.LineJoin = 'Round'
    $g.TranslateTransform(0, $canvas * .026)
    $g.DrawPath($shadow, $path)
    $g.ResetTransform()
    $g.DrawPath($edge, $path)
    $g.FillPath($ink, $path)
    $small = [Drawing.Bitmap]::new($size, $size)
    $output = [Drawing.Graphics]::FromImage($small)
    $output.InterpolationMode = 'HighQualityBicubic'
    $output.PixelOffsetMode = 'Half'
    $output.DrawImage($bitmap, 0, 0, $size, $size)
    $memory = [IO.MemoryStream]::new()
    $small.Save($memory, [Drawing.Imaging.ImageFormat]::Png)
    $png = $memory.ToArray()
    foreach ($item in @($output,$small,$memory,$edge,$shadow,$path,$matrix,$g,$bitmap)) { $item.Dispose() }
    return ,$png
}

$sizes = 16,20,24,28,32,40,48,64,96,128,256
$icons = @{}
$writer = [IO.BinaryWriter]::new([IO.File]::Create($destination))
try {
    [IO.File]::WriteAllBytes((Join-Path $PSScriptRoot '..\build\mac-icon.png'), (New-KtvImage 512))
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    foreach ($size in $sizes) {
        $png = New-KtvImage $size
        $icons[$size] = $png
        $writer.Write([byte]($size % 256))
        $writer.Write([byte]($size % 256))
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$png.Length)
        $writer.Write([uint32]$offset)
        $offset += $png.Length
    }
    foreach ($size in $sizes) { $writer.Write([byte[]]$icons[$size]) }
} finally {
    $writer.Dispose()
    $letters.Dispose()
    $font.Dispose()
    $ink.Dispose()
}
