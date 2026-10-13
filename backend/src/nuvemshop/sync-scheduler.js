import { config } from '../config.js';
import { getSyncContactEmail } from '../database.js';
import { isSyncRunning, syncAll, waitForSync } from './service.js';

let timer = null;
let schedulerStarted = false;
let nextRunAt = null;
let schedulerGeneration = 0;

const intervalMilliseconds = () => config.nuvemshopSyncIntervalMinutes * 60 * 1000;

function scheduleNextRun(generation) {
  if (!schedulerStarted || generation !== schedulerGeneration) return;
  nextRunAt = new Date(Date.now() + intervalMilliseconds()).toISOString();
  timer = setTimeout(() => runScheduledSync(generation), intervalMilliseconds());
  timer.unref();
}

async function runScheduledSync(generation) {
  timer = null;
  nextRunAt = null;
  if (!schedulerStarted || generation !== schedulerGeneration) return;

  try {
    await syncAll(getSyncContactEmail());
  } catch {
    // The shared sync service persists and logs failures.
  } finally {
    scheduleNextRun(generation);
  }
}

export function startNuvemshopSyncScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;
  schedulerGeneration += 1;
  console.info(
    `Sincronização automática Nuvemshop iniciada; intervalo de ${config.nuvemshopSyncIntervalMinutes} minuto(s).`,
  );
  void runScheduledSync(schedulerGeneration);
}

export async function stopNuvemshopSyncScheduler() {
  schedulerStarted = false;
  schedulerGeneration += 1;
  if (timer) clearTimeout(timer);
  timer = null;
  nextRunAt = null;
  await waitForSync();
}

export function getNuvemshopSchedulerStatus() {
  return {
    isRunning: isSyncRunning(),
    intervalMinutes: config.nuvemshopSyncIntervalMinutes,
    nextRunAt,
    enabled: schedulerStarted,
  };
}
