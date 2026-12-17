# syntax=docker/dockerfile:1

FROM node:20-alpine

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    NODE_ENV=production

# Install Node.js dependencies
COPY package.json tsconfig.json ./
RUN npm install

# Copy source and copy pre-compiled worker
COPY src ./src
COPY dist ./dist

# Start the BullMQ worker
CMD ["node", "dist/worker.js"]