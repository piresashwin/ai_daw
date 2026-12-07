// Brain settings from environment variables (see ../../.env.example).

export const config = {
  port: Number(process.env.BRAIN_PORT ?? 7800),
  token: process.env.BRAIN_TOKEN ?? 'dev',
  engine: (process.env.ENGINE ?? 'mock') as 'mock' | 'http',
  audioHostUrl: (process.env.AUDIO_HOST_URL ?? 'http://127.0.0.1:7801').replace(/\/$/, ''),
  audioHostToken: process.env.AUDIO_HOST_TOKEN ?? 'dev',
  llm: {
    baseUrl: (process.env.LLM_BASE_URL ?? 'http://localhost:1234/v1').replace(/\/$/, ''),
    model: process.env.LLM_MODEL ?? 'google/gemma-4-e2b',
    apiKey: process.env.LLM_API_KEY ?? 'lm-studio',
  },
};
