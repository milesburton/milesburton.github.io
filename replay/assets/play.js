// Loads a session's events and replays them with rrweb-player. The player renders the
// recording in a sandboxed iframe with scripts disabled; never enable UNSAFE_replayCanvas.
(async () => {
  const target = document.getElementById('player');
  if (!target) return;
  const res = await fetch(`/api/sessions/${encodeURIComponent(target.dataset.session ?? '')}/events`);
  if (!res.ok) {
    target.textContent = 'Could not load this recording.';
    return;
  }
  const events = await res.json();
  if (events.length < 2) {
    target.textContent = 'This recording is too short to replay.';
    return;
  }
  const lib = window.rrwebPlayer;
  const Player = lib.default ?? lib;
  const width = Math.min(target.clientWidth || 1024, 1200);
  new Player({
    target,
    props: {
      events,
      width,
      height: Math.round(width * 0.6),
      autoPlay: false,
      skipInactive: true,
      showDebug: false,
    },
  });
})();
