import { useEffect, useRef, useState } from 'react';
import { PHOTO_COLOURS, coloursFromPixels, downscaleSize } from '../../../lib/photoPalette.js';
import './photo-palette.css';

// Colours from a photo. The picture is read in this browser and never uploaded.
// On a phone the input opens the camera; on a desktop it opens a file picker.

async function readPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('That file did not open as a picture.'));
      img.src = url;
    });
    const { width, height } = downscaleSize(image.naturalWidth || image.width, image.naturalHeight || image.height);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, width, height);
    const colours = coloursFromPixels(context.getImageData(0, 0, width, height).data, { count: PHOTO_COLOURS });
    if (colours.length < 2) throw new Error('No colours were found in that picture.');
    // A small copy of the photo for the thumbnail; the original is dropped right away.
    return { colours, thumb: canvas.toDataURL('image/jpeg', 0.7) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A boxed panel: choose a photo, see it with its five colours, then make a
 * swatch, use it on the selected layer, or try another photo.
 * `onMake(colours)` and `onUse(colours)` do the work; `onUse` is null when
 * nothing is selected that could take a pattern.
 */
export function PhotoPalette({ onMake, onUse = null, onClose }) {
  const input = useRef(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  useEffect(() => { input.current?.click(); }, []);
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const choose = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) { if (!result) onClose(); return; }
    setBusy(true); setError(''); setDone('');
    try { setResult(await readPhoto(file)); } catch (problem) { setError(problem.message || 'That picture could not be read.'); }
    setBusy(false);
  };
  const act = (run, message) => { run(result.colours); setDone(message); };

  return (
    <div className="phc" role="dialog" aria-label="Colours from a photo" data-testid="photo-palette">
      <input ref={input} className="phc-file" type="file" accept="image/*" capture="environment" data-testid="photo-palette-input"
             aria-label="Choose a photo" onChange={choose}/>
      <div className="phc-head">Colours from a photo</div>
      {busy && <p className="phc-note" role="status">Looking at your photo...</p>}
      {error && <p className="phc-note phc-error" role="alert" data-testid="photo-palette-error">{error}</p>}
      {!result && !busy && !error && <p className="phc-note">Choose a photo of a sunset, a painting or a piece of fabric.</p>}
      {result && (
        <div className="phc-body">
          <img className="phc-thumb" src={result.thumb} alt="Your photo"/>
          <div className="phc-colours" data-testid="photo-palette-colours">
            {result.colours.map(colour => <span key={colour} className="phc-dot" style={{ background: colour }} title={colour}/>)}
          </div>
        </div>
      )}
      {done && <p className="phc-note" role="status" data-testid="photo-palette-done">{done}</p>}
      <div className="phc-actions">
        {result && <button type="button" className="btn primary" data-testid="photo-palette-make" onClick={() => act(onMake, 'Added to your swatches.')}>Make a swatch</button>}
        {result && onUse && <button type="button" className="btn" data-testid="photo-palette-use" onClick={() => act(onUse, 'Now playing on the selected layer.')}>Use on selected layer</button>}
        <button type="button" className="btn" data-testid="photo-palette-another" onClick={() => input.current?.click()}>{result ? 'Try another photo' : 'Choose a photo'}</button>
        <button type="button" className="btn" data-testid="photo-palette-close" onClick={onClose}>{done ? 'Done' : 'Cancel'}</button>
      </div>
    </div>
  );
}
