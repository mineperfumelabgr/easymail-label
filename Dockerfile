FROM node:24-alpine3.22
RUN apk add --no-cache openssl py3-reportlab font-dejavu

EXPOSE 3000

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json ./

RUN npm ci --omit=dev && npm cache clean --force

COPY . .

ARG SHOPIFY_APP_URL
RUN npx prisma generate && npm run build

CMD ["npm", "run", "docker-start"]
