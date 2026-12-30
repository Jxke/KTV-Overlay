param([switch]$Once, [int]$ParentProcessId = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime]
$asTaskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Wait-MediaOperation($operation, [Type]$resultType) {
  $task = $asTaskMethod.MakeGenericMethod($resultType).Invoke($null, @($operation))
  if (-not $task.Wait(3000)) { throw 'WinRT operation timed out' }
  $task.Result
}
$manager = Wait-MediaOperation ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$parent = if ($ParentProcessId -gt 0) { Get-Process -Id $ParentProcessId -ErrorAction SilentlyContinue }
if ($ParentProcessId -gt 0 -and !$parent) { return }
$idle = $false
while (!$parent -or !$parent.HasExited) {
  $items = @()
  foreach($session in $manager.GetSessions()) {
    try {
      if ($session.SourceAppUserModelId -notmatch 'chrome|spotify|msedge') { continue }
      # Paused sessions cannot supply an active playback candidate. Avoid a
      # WinRT asynchronous metadata request on every idle polling cycle.
      $playback = $session.GetPlaybackInfo()
      if (!$Once -and [string]$playback.PlaybackStatus -ne 'Playing') { continue }
      $props = Wait-MediaOperation ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $timeline = $session.GetTimelineProperties()
      $items += [pscustomobject]@{id=$session.SourceAppUserModelId;title=$props.Title;artist=$props.Artist;album=$props.AlbumTitle;status=[string]$playback.PlaybackStatus;position=$timeline.Position.TotalSeconds;end=$timeline.EndTime.TotalSeconds;updated=$timeline.LastUpdatedTime.ToString('o');rate=$playback.PlaybackRate}
    } catch { }
  }
  # Keep active clock samples flowing, but signal an idle transition just once.
  if ($items.Count -gt 0) {
    [Console]::WriteLine((ConvertTo-Json -InputObject $items -Compress -Depth 4))
    $idle = $false
  } elseif (!$idle) {
    [Console]::WriteLine('[]')
    $idle = $true
  }
  if ($Once) { break }
  # Poll less while idle, preserving the active one-second playback clock.
  if ($idle) { Start-Sleep -Milliseconds 2000 } else { Start-Sleep -Milliseconds 1000 }
}
