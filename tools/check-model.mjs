import { readFileSync } from 'node:fs';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { evaluateCatalog } from '../dist/catalog.mjs';

function check(args) {
  const [agent, model, rawExit, flag, effort] = args;
  if ((args.length !== 3 && !(args.length === 5 && flag === '--effort' && effort)) || !/^(?:0|-?[1-9][0-9]*)$/.test(rawExit)) return 'INVALID_ARGS';
  const exit = Number(rawExit);
  const preflight = evaluateCatalog(exit, agent, model, undefined);
  if (preflight === 'INVALID_ARGS' || preflight === 'ORCA_EXIT_NONZERO') return preflight;

  let bytes;
  try {
    bytes = readFileSync(0);
  } catch {
    return 'INPUT_ERROR';
  }
  let envelope;
  try {
    // The decoder removes at most one leading UTF-8 BOM.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.trim() === '' && !text.includes('\ufeff')) return 'EMPTY_INPUT';
    envelope = JSON.parse(text);
  } catch {
    return 'INVALID_JSON';
  }
  return evaluateCatalog(exit, agent, model, envelope, effort);
}

const reason = check(process.argv.slice(2));
process.stdout.write(`${reason}\n`);
process.exitCode = reason === 'LISTED' ? 0 : 1;
