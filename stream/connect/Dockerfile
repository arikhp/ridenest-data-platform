# Kafka Connect (standalone) + Snowflake Connector for Kafka v4 (high-performance Snowpipe Streaming).
# One container per environment and load session: reads the Event Hub (Kafka protocol) and streams into
# RIDENEST_<ENV>.BRONZE.RAW_HF_TELEMETRY. Built by stream-images.yml.
ARG KAFKA_VERSION=4.1.1
ARG CONNECTOR_VERSION=4.3.1

FROM alpine:3.20 AS jar
ARG CONNECTOR_VERSION
RUN apk add --no-cache curl \
 && base=https://repo1.maven.org/maven2/com/snowflake/snowflake-kafka-connector/${CONNECTOR_VERSION} \
 && curl -fsSLo /connector.jar "$base/snowflake-kafka-connector-${CONNECTOR_VERSION}.jar" \
 && echo "$(curl -fsSL "$base/snowflake-kafka-connector-${CONNECTOR_VERSION}.jar.sha1")  /connector.jar" | sha1sum -c - \
 && mkdir /bc && cd /bc \
 && for a in bc-fips/2.1.0/bc-fips-2.1.0 bcpkix-fips/2.1.8/bcpkix-fips-2.1.8 bcutil-fips/2.1.4/bcutil-fips-2.1.4; do \
      u=https://repo1.maven.org/maven2/org/bouncycastle/$a.jar; f=$(basename "$u"); \
      curl -fsSLo "$f" "$u" && echo "$(curl -fsSL "$u.sha1")  $f" | sha1sum -c - || exit 1; \
    done

FROM apache/kafka:${KAFKA_VERSION}
COPY --from=jar /connector.jar /opt/kafka/plugins/snowflake/snowflake-kafka-connector.jar
# The connector loads BouncyCastle FIPS at start-up (key-pair auth), but its jar doesn't bundle it (NoClassDefFoundError
# org/bouncycastle/jcajce/provider/BouncyCastleFipsProvider without these). Versions as in Snowflake's install docs.
COPY --from=jar /bc/ /opt/kafka/plugins/snowflake/
COPY entrypoint.sh log4j2.yaml /opt/connect/
ENTRYPOINT ["/bin/sh", "/opt/connect/entrypoint.sh"]
