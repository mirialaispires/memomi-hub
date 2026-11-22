import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

const classifierPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../assistant/intent_classifier.py',
);
const MAX_OUTPUT_BYTES = 16 * 1024;
const PROCESS_TIMEOUT_MS = 3000;

export class AssistantProcessorError extends Error {
  constructor(message, code = 'PROCESSOR_UNAVAILABLE') {
    super(message);
    this.name = 'AssistantProcessorError';
    this.code = code;
  }
}

export function classifyIntent(message) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(config.pythonBin, [classifierPath], { windowsHide: true });
    } catch (error) {
      reject(new AssistantProcessorError('Não foi possível iniciar o classificador Python.'));
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    let outputBytes = 0;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(result);
    };
    const timeout = setTimeout(() => {
      child.kill();
      finish(new AssistantProcessorError('O classificador Python excedeu o tempo limite.', 'PROCESSOR_TIMEOUT'));
    }, PROCESS_TIMEOUT_MS);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      outputBytes += Buffer.byteLength(chunk, 'utf8');
      if (outputBytes > MAX_OUTPUT_BYTES) {
        child.kill();
        finish(new AssistantProcessorError('A resposta do classificador Python excedeu o limite.'));
        return;
      }
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4096) stderr += chunk.slice(0, 4096 - stderr.length);
    });
    child.on('error', () => {
      finish(new AssistantProcessorError('Python não está disponível. Configure PYTHON_BIN no backend/.env.'));
    });
    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        finish(new AssistantProcessorError(
          stderr.trim() ? 'O classificador Python não conseguiu processar a mensagem.' : 'Falha ao executar o classificador Python.',
        ));
        return;
      }
      try {
        const result = JSON.parse(stdout);
        if (
          !result || typeof result !== 'object'
          || typeof result.intent !== 'string'
          || typeof result.query !== 'string'
          || !(result.order_number === null || typeof result.order_number === 'string')
        ) {
          throw new TypeError('Formato inválido.');
        }
        finish(null, result);
      } catch {
        finish(new AssistantProcessorError('O classificador Python retornou uma resposta inválida.'));
      }
    });
    child.stdin.on('error', () => {
      finish(new AssistantProcessorError('Não foi possível enviar a mensagem ao classificador Python.'));
    });
    child.stdin.end(JSON.stringify({ message }));
  });
}
