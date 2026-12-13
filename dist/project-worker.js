import {createWorkspaceReceiver} from './project-writer.js';
import {createSnapshotSaver} from './project-store.js';

const receive = createWorkspaceReceiver(createSnapshotSaver());
self.onmessage = async event => {
  try { self.postMessage({result:await receive(event.data)}); }
  catch (error) {
    const {message, code, originalMessage, storage} = error;
    self.postMessage({error:{message, code, originalMessage, storage}});
  }
};
