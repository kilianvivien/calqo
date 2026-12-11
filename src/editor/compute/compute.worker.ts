/// <reference lib="webworker" />
import { createJobDispatcher } from '@/lib/adapters/compute/jobProtocol';
import type {
  ComputeWorkerRequest,
  ComputeWorkerResponse,
} from '@/lib/adapters/compute/jobProtocol';
import { computeJobs, transferablesOf } from './jobs';

/** Compute worker (roadmap-1.0 §4.2): runs pixel and inference jobs off the
 * main thread. Jobs are registered in `./jobs`. */

const ctx = self as unknown as DedicatedWorkerGlobalScope;

const dispatch = createJobDispatcher(
  computeJobs,
  (message: ComputeWorkerResponse, transfer?: Transferable[]) =>
    ctx.postMessage(message, transfer ?? []),
  transferablesOf,
);

ctx.onmessage = (event: MessageEvent<ComputeWorkerRequest>) => {
  void dispatch(event.data);
};
