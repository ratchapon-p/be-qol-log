# ขั้น build รันบนสถาปัตยกรรมของเครื่องที่สั่ง (เร็ว ไม่ต้อง emulate) ได้ JavaScript ล้วน
# ถ้าวันหนึ่งเพิ่ม dependency ที่มีโค้ด native ต้องเอา --platform ออก ไม่งั้นได้ binary ผิดสถาปัตยกรรม
FROM --platform=$BUILDPLATFORM node:26.12.1-alpine AS build

RUN npm install -g --force yarn@1.22.22

WORKDIR /app

COPY package*.json yarn.lock* ./
RUN yarn install --frozen-lockfile

COPY . .
RUN yarn tsc


RUN yarn install --production --frozen-lockfile --ignore-scripts

FROM node:26.12.1-alpine AS release

WORKDIR /app

RUN adduser -D app

COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/build ./build
COPY --from=build --chown=app:app /app/package.json ./package.json

COPY --from=build --chown=app:app /app/.env.example ./.env.example

USER app

ENV NODE_ENV=production
EXPOSE 8080

ENTRYPOINT ["node", "."]