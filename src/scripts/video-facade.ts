// Click-to-load YouTube facade: a .video-thumb button (self-hosted thumbnail)
// is swapped for a youtube-nocookie.com iframe only when clicked, so nothing
// is requested from YouTube on page load.
document.querySelectorAll<HTMLButtonElement>('.video-thumb[data-video-id]').forEach((thumb) => {
	thumb.addEventListener('click', () => {
		const id = thumb.dataset.videoId;
		if (!id) return;
		const iframe = document.createElement('iframe');
		iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1`;
		iframe.title = thumb.getAttribute('aria-label') ?? 'YouTube video player';
		iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
		iframe.allowFullscreen = true;
		iframe.loading = 'lazy';
		iframe.className = 'video-embed';
		thumb.replaceWith(iframe);
	});
});
