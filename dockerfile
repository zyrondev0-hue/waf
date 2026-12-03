# Official Microsoft Playwright image — includes Chromium + all system deps
FROM mcr.microsoft.com/playwright:v1.52.0-noble

WORKDIR /app

# Install npm deps first (better layer caching)
COPY package*.json ./
RUN npm ci

# Copy application code
COPY . .

# Playwright browsers live here in the official image
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV NODE_OPTIONS=--max-old-space-size=4096

# Railway injects PORT; your script reads process.env.PORT (defaults 5555)
EXPOSE 5555

CMD ["node", "waf_solver.js"]
