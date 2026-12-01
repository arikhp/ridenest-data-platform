# Kafka Connect (standalone) + Snowflake Connector for Kafka v4 (high-performance Snowpipe Streaming).
# One container per environment and load session: reads the Event Hub (Kafka protocol) and streams into
# RIDENEST_<ENV>.BRONZE.RAW_HF_TELEMETRY. Built by stream-images.yml.
#
# Base: a glibc image. The v4 connector streams through a native (Rust, JNI) library that needs glibc/libgcc_s; on
# the Alpine-based apache/kafka image it fails with "Error loading shared library libgcc_s.so.1" (2026-11-30).
ARG KAFKA_VERSION=4.1.1
ARG SCALA_VERSION=2.13
ARG CONNECTOR_VERSION=4.4.0

FROM eclipse-temurin:21-jre-noble AS download
ARG KAFKA_VERSION
ARG SCALA_VERSION
ARG CONNECTOR_VERSION
RUN set -eux; \
    apt-get update; apt-get install -y --no-install-recommends curl ca-certificates; rm -rf /var/lib/apt/lists/*; \
    # Kafka (Apache release, SHA-512 checked; the .sha512 file is "name: HEX HEX ...")
    k=kafka_${SCALA_VERSION}-${KAFKA_VERSION}; base=https://archive.apache.org/dist/kafka/${KAFKA_VERSION}; \
    curl -fsSLo /tmp/kafka.tgz "$base/$k.tgz"; \
    want=$(curl -fsSL "$base/$k.tgz.sha512" | cut -d: -f2 | tr -d ' \n\r' | tr 'A-F' 'a-f'); \
    [ "$(sha512sum /tmp/kafka.tgz | cut -d' ' -f1)" = "$want" ]; \
    mkdir -p /opt/kafka; tar -xzf /tmp/kafka.tgz -C /opt/kafka --strip-components=1; \
    # Snowflake connector + the BouncyCastle FIPS jars it loads at start-up (sha1 from Maven Central). Versions follow the
    # connector's pom (4.4.0: bcpkix-fips 2.1.12 -> bcutil-fips >= 2.1.7 -> bc-fips 2.1.x).
    # 4.4.0 also enables ERROR_LOGGING on the target table at start-up: rejected rows go to its error table, not /dev/null.
    mkdir -p /opt/kafka/plugins/snowflake; cd /opt/kafka/plugins/snowflake; \
    for a in com/snowflake/snowflake-kafka-connector/${CONNECTOR_VERSION}/snowflake-kafka-connector-${CONNECTOR_VERSION} \
             org/bouncycastle/bc-fips/2.1.3/bc-fips-2.1.3 \
             org/bouncycastle/bcpkix-fips/2.1.12/bcpkix-fips-2.1.12 \
             org/bouncycastle/bcutil-fips/2.1.8/bcutil-fips-2.1.8; do \
      u=https://repo1.maven.org/maven2/$a.jar; f=$(basename "$u"); \
      curl -fsSLo "$f" "$u"; echo "$(curl -fsSL "$u.sha1")  $f" | sha1sum -c -; \
    done

FROM eclipse-temurin:21-jre-noble
COPY --from=download /opt/kafka /opt/kafka
COPY entrypoint.sh log4j2.yaml /opt/connect/
RUN useradd --system --uid 10001 --home-dir /tmp connect
USER 10001
ENTRYPOINT ["/bin/sh", "/opt/connect/entrypoint.sh"]
