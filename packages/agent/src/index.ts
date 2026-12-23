// Genie. It reaches the shop only through the MCP server, like any other assistant.
export type { LlmCall, QuotaStore } from './gateway';
export { createGenie, type Genie, type GenieConfig } from './genie';
export type { Understanding } from './reading';
export type { GenieMessage, GeniePart } from './stream';
export { canHear, createVoice, type Heard, type Voice, type VoiceConfig } from './voice';
