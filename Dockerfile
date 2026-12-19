# The delivery harness as one OCI image for the Sim Hours sandbox (linux/amd64).
# Serves the Factory contract v1 front door on $PORT. No dependencies beyond Node 24 and git.
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
COPY bin ./bin
COPY src ./src
COPY tests ./tests
ENV NODE_ENV=production \
    PORT=8080 \
    SIMHOURS_WORKDIR=/work \
    NO_RELAY=1
RUN mkdir -p /work && chown -R node:node /work /app
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "--no-warnings", "bin/harness.mjs"]
