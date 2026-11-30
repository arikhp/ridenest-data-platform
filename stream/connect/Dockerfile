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
 && echo "$(curl -fsSL "$base/snowflake-kafka-connector-${CONNECTOR_VERSION}.jar.sha1")  /connector.jar" | sha1sum -c -

FROM apache/kafka:${KAFKA_VERSION}
COPY --from=jar /connector.jar /opt/kafka/plugins/snowflake/snowflake-kafka-connector.jar
COPY entrypoint.sh log4j2.yaml /opt/connect/
ENTRYPOINT ["/bin/sh", "/opt/connect/entrypoint.sh"]
