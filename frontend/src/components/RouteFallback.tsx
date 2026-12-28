// Shown while a page loads. The .radar styles live in index.html so the same
// animation can appear on first visit, before any JavaScript has run.
export default function RouteFallback() {
  return (
    <div className="radar" role="status" aria-label="Loading">
      <i />
    </div>
  );
}
