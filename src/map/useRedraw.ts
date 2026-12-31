import { useEffect, useState } from 'react';

const drawingMs = 400;

/**
 * Google's map shows a picture of each marker, not the marker itself. This is true for a moment after the
 * content changes, for `tracksViewChanges`: taking new pictures all the time would drain the battery.
 */
export function useRedraw(content: string) {
  const [drawn, setDrawn] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setDrawn(content), drawingMs);
    return () => clearTimeout(timer);
  }, [content]);
  return drawn !== content;
}
