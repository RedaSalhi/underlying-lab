/* Pricing thread. Each worker keeps its own Simulator: the fixed seed gives every worker the
   same normals, so common random numbers hold across threads, as in the server's process pool. */
import { Simulator, analyse, drivers } from './engine.js';

let sim = null;
let specs = null;

self.onmessage = ({ data }) => {
  const { id, kind, jobs } = data;
  try {
    if (data.specs) specs = data.specs;
    if (!sim || sim.nPaths !== data.paths) sim = new Simulator(data.paths);
    const results = jobs.map((job) => (kind === 'drivers' ? drivers(specs, sim, job) : analyse(specs, sim, job)));
    self.postMessage({ id, results });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
