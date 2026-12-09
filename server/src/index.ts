import { httpServer } from './app';

const PORT = Number(process.env.PORT) || 3000;

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`🎉 Party game server: http://0.0.0.0:${PORT}`);
});
