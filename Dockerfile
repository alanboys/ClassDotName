FROM node:24-bookworm-slim

WORKDIR /app
COPY --chown=node:node server.cjs ./server.cjs
COPY --chown=node:node web/index.html ./web/index.html
RUN mkdir /data && chown node:node /data
USER node

ENV HOST=0.0.0.0 PORT=8080 CLASSBOOK_USERS_FILE=/data/users.json
EXPOSE 8080
VOLUME ["/data"]
CMD ["node", "server.cjs"]
