#!/bin/sh
# Writes the standalone worker + sink config from the environment and starts Kafka Connect.
# Env: EVENTHUB_CONNECTION (Listen SAS connection string), KAFKA_TOPIC, CONNECTOR_NAME, TASKS,
#      SF_URL (https://<org>-<account>.snowflakecomputing.com), SF_USER, SF_ROLE, SF_DATABASE, SF_SCHEMA, SF_TABLE,
#      SF_PRIVATE_KEY (PKCS#8 PEM, unencrypted)
set -eu
: "${EVENTHUB_CONNECTION:?}" "${SF_URL:?}" "${SF_USER:?}" "${SF_ROLE:?}" "${SF_DATABASE:?}" "${SF_PRIVATE_KEY:?}"
TOPIC=${KAFKA_TOPIC:-tlv-telemetry}
NS=$(printf '%s' "$EVENTHUB_CONNECTION" | sed -n 's|.*Endpoint=sb://\([^.]*\)\..*|\1|p')
KEY=$(printf '%s' "$SF_PRIVATE_KEY" | grep -v -- '-----' | tr -d '\r\n ')
JAAS="org.apache.kafka.common.security.plain.PlainLoginModule required username=\"\$ConnectionString\" password=\"$EVENTHUB_CONNECTION\";"
mkdir -p /tmp/connect
{
  echo "bootstrap.servers=$NS.servicebus.windows.net:9093"
  echo "plugin.path=/opt/kafka/plugins"
  echo "offset.storage.file.filename=/tmp/connect/offsets"
  echo "listeners=http://0.0.0.0:8083"
  echo "key.converter=org.apache.kafka.connect.storage.StringConverter"
  echo "value.converter=org.apache.kafka.connect.json.JsonConverter"
  echo "value.converter.schemas.enable=false"
  for p in "" consumer. producer. admin.; do
    echo "${p}security.protocol=SASL_SSL"
    echo "${p}sasl.mechanism=PLAIN"
    echo "${p}sasl.jaas.config=$JAAS"
    echo "${p}request.timeout.ms=60000"
    echo "${p}metadata.max.age.ms=180000"
  done
  echo "consumer.session.timeout.ms=30000"
  echo "consumer.auto.offset.reset=earliest"
  echo "consumer.max.poll.records=1000"
} > /tmp/connect/worker.properties
{
  echo "name=${CONNECTOR_NAME:-RIDENEST_HF}"
  echo "connector.class=com.snowflake.kafka.connector.SnowflakeStreamingSinkConnector"
  echo "tasks.max=${TASKS:-2}"
  echo "topics=$TOPIC"
  echo "snowflake.topic2table.map=$TOPIC:${SF_TABLE:-RAW_HF_TELEMETRY}"
  echo "snowflake.url.name=$SF_URL"
  echo "snowflake.user.name=$SF_USER"
  echo "snowflake.private.key=$KEY"
  echo "snowflake.role.name=$SF_ROLE"
  echo "snowflake.database.name=$SF_DATABASE"
  echo "snowflake.schema.name=${SF_SCHEMA:-BRONZE}"
  echo "snowflake.enable.schematization=false"
  echo "snowflake.streaming.validate.compatibility.with.classic=false"
  echo "key.converter=org.apache.kafka.connect.storage.StringConverter"
  echo "value.converter=org.apache.kafka.connect.json.JsonConverter"
  echo "value.converter.schemas.enable=false"
} > /tmp/connect/sink.properties
chmod 600 /tmp/connect/*.properties
export KAFKA_LOG4J_OPTS="-Dlog4j2.configurationFile=/opt/connect/log4j2.yaml"
export KAFKA_HEAP_OPTS="${KAFKA_HEAP_OPTS:--Xms512m -Xmx1g}"  # the Snowpipe Streaming SDK also uses off-heap memory
echo "connect: $CONNECTOR_NAME <- $NS/$TOPIC -> $SF_DATABASE.${SF_SCHEMA:-BRONZE}.${SF_TABLE:-RAW_HF_TELEMETRY}"
exec /opt/kafka/bin/connect-standalone.sh /tmp/connect/worker.properties /tmp/connect/sink.properties
