# Use the official Playwright image
FROM mcr.microsoft.com/playwright:v1.52.0-noble

WORKDIR /app

# Copy package files and install dependencies
COPY package*.json ./
RUN npm ci

# Copy the rest of your application code
COPY . .

# Expose the port your app listens on (defaults to 5555 in your script)
EXPOSE 5555

# Start the application
CMD ["node", "waf_solver.js"]
