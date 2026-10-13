const path = require('node:path');
const dotenv = require('dotenv');

const backendDir = __dirname;
dotenv.config({ path: path.join(backendDir, '.env') });

module.exports = {
  apps: [{
    name: 'memomi-backend',
    script: 'src/server.js',
    cwd: backendDir,
    interpreter: process.execPath,
    instances: 1,
    exec_mode: 'fork',
    autorestart: true,
    watch: false,
    min_uptime: '10s',
    max_restarts: 10,
    restart_delay: 5000,
    kill_timeout: 10000,
    time: true,
    env: {
      NODE_ENV: process.env.NODE_ENV || 'development',
    },
  }],
};
