module.exports = {
  apps: [
    {
      name: "gcontroller",
      script: "server.js",
      cwd: __dirname,
      autorestart: true,
      max_memory_restart: "250M",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        HOST: "0.0.0.0"
      }
    }
  ]
};
