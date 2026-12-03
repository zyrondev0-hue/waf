# Use the official Playwright image (version number should match the playwright version in your package.json)
FROM mcr.microsoft.com/playwright:v1.52.0-noble

WORKDIR /app

# Copy dependency files and install npm packages
COPY package*.json ./
RUN npm ci

# Copy the remaining code
COPY . .

# Railway will inject the PORT environment variable, your script already reads process.env.PORT
# Default 5555 is fine, Railway will automatically map it

# Start the application
CMD ["node", "waf_solver.js"]
