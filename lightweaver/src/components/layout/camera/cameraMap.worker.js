// The heavy part of reading a film, away from the window: spots of light in each picture, and
// at the end which light is which.
import { cameraPlan } from '../../../lib/cameraMap/cameraCode.js';
import { createSpotFinder } from '../../../lib/cameraMap/cameraSpots.js';
import { readFilm } from '../../../lib/cameraMap/cameraRead.js';
import { fitPlaces } from '../../../lib/cameraMap/cameraFit.js';

let findSpots = null;

self.onmessage = ({ data }) => {
  try {
    if (data.type === 'start') findSpots = createSpotFinder(data.width, data.height);
    else if (data.type === 'picture') {
      const spots = findSpots(new Uint8ClampedArray(data.rgba));
      self.postMessage({ type: 'spots', t: data.t, spots }, [spots.buffer]);
    } else if (data.type === 'read') {
      const { places, rounds, at } = readFilm(data.film, cameraPlan(data.count));
      self.postMessage({ type: 'read', result: { rounds, at, ...fitPlaces(places, data.strips, data.film) } });
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message || error) });
  }
};
