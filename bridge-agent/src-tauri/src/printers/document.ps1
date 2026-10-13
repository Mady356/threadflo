# Compiled into the helper. Document/printer values arrive as JSON on stdin,
# never interpolated into code or evaluated. Runs in the logged-in user session.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -AssemblyName System.Drawing
$doc = [Drawing.Printing.PrintDocument]::new()
$font = [Drawing.Font]::new('Segoe UI', 10)
try {
  $doc.PrinterSettings.PrinterName = $inputData.printer
  if (!$doc.PrinterSettings.IsValid) { throw 'Selected printer is not installed' }
  $doc.DocumentName = $inputData.document.title
  $paper = @($doc.PrinterSettings.PaperSizes | Where-Object { $_.Kind.ToString() -eq $inputData.document.paper })
  if ($paper.Count -eq 0) { throw 'Selected printer does not support the requested A4/A5 paper size' }
  $doc.DefaultPageSettings.PaperSize = $paper[0]
  $doc.DefaultPageSettings.Margins = [Drawing.Printing.Margins]::new(40,40,40,40)
  $doc.PrintController = [Drawing.Printing.StandardPrintController]::new()
  $script:remaining = ($inputData.document.title + "`r`n`r`n" + ($inputData.document.lines -join "`r`n"))
  $script:pageNumber = 0
  $doc.add_PrintPage({
    param($sender, $e)
    $script:pageNumber++
    if ($script:pageNumber -gt 100) { throw 'Document exceeds 100 pages' }
    $bounds = $e.MarginBounds
    $top = [single]$bounds.Top
    $qr = $inputData.document.qr
    if ($script:pageNumber -eq 1 -and $qr) {
      # 1 inch QR plus four-module quiet zone, never a fetched URL/image.
      $cell = 100.0 / ($qr.Count + 8)
      for ($r=0; $r -lt $qr.Count; $r++) {
        for ($c=0; $c -lt $qr.Count; $c++) {
          if ($qr[$r][$c]) { $e.Graphics.FillRectangle([Drawing.Brushes]::Black, [single]($bounds.Left+($c+4)*$cell), [single]($top+($r+4)*$cell), [single]$cell, [single]$cell) }
        }
      }
      $top += 112
    }
    $area = [Drawing.RectangleF]::new($bounds.Left,$top,$bounds.Width,($bounds.Bottom-$top-24))
    $fit = 0; $lines = 0
    $format = [Drawing.StringFormat]::new()
    $format.FormatFlags = [Drawing.StringFormatFlags]::LineLimit
    try {
      $null = $e.Graphics.MeasureString($script:remaining,$font,$area.Size,$format,[ref]$fit,[ref]$lines)
      if ($fit -le 0) { throw 'Printer has no usable page area' }
      $e.Graphics.DrawString($script:remaining.Substring(0,$fit),$font,[Drawing.Brushes]::Black,$area,$format)
      $script:remaining = $script:remaining.Substring($fit)
      $e.Graphics.DrawString(('Page '+$script:pageNumber),$font,[Drawing.Brushes]::Black,[single]$bounds.Left,[single]($bounds.Bottom-18))
      $e.HasMorePages = $script:remaining.Length -gt 0
    } finally { $format.Dispose() }
  })
  $doc.Print()
} finally { $font.Dispose(); $doc.Dispose() }
