export async function loadConfig() {
  const response = await fetch(import.meta.env.BASE_URL + 'config/game.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('게임 설정을 불러오지 못했습니다.');
  const config = await response.json();
  if (!config.game || !config.input || !config.ai) throw new Error('게임 설정 파일을 확인해 주세요.');
  for (const value of [config.game.hitWindow, config.game.collisionRadius, config.ai.inputSize, config.ai.maxFps]) {
    if (!Number.isFinite(value) || value <= 0) throw new Error('게임 설정값을 확인해 주세요.');
  }
  return config;
}
