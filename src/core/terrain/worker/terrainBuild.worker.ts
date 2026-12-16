import { createWorkerState, handleWorkerMessage, type WorkerReply, type WorkerTask } from './terrainBuildHandler'
import type { FromWorkerMessage, ToWorkerMessage } from './terrainBuildProtocol'

const state = createWorkerState()
// self в воркере — DedicatedWorkerGlobalScope; корневой tsconfig несёт DOM-типы, поэтому postMessage типизируется структурно
const post = (self as unknown as { postMessage(message: FromWorkerMessage, transfer: Transferable[]): void }).postMessage.bind(self)

// В отличие от микрозадач, события порта чередуются с запросами геометрии.
const turns = new MessageChannel()
const tasks: WorkerTask[] = []
function defer(task: WorkerTask): void {
  tasks.push(task)
  turns.port2.postMessage(null)
}
function reply(out: WorkerReply): void {
  if (out) post(out.message, out.transfer)
}
turns.port1.onmessage = () => reply(tasks.shift()!())
self.onmessage = (event: MessageEvent<ToWorkerMessage>): void => {
  reply(handleWorkerMessage(state, event.data, defer))
}
