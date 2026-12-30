FROM postgres:16-alpine AS builder

RUN apk add --no-cache build-base
ADD --checksum=sha256:a9094dfb85ccdde3cbb295f1086d4c71a20db1d26bf1d6c39f07a7d164033eb4 \
    https://codeload.github.com/pgvector/pgvector/tar.gz/refs/tags/v0.8.1 /tmp/pgvector.tar.gz
RUN mkdir -p /tmp/pgvector && \
    tar -xzf /tmp/pgvector.tar.gz -C /tmp/pgvector --strip-components=1 && \
    make -C /tmp/pgvector OPTFLAGS='' with_llvm=no && \
    make -C /tmp/pgvector with_llvm=no DESTDIR=/opt/pgvector install

FROM postgres:16-alpine
COPY --from=builder /opt/pgvector/ /
