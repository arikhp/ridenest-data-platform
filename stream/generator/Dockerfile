# ScootTrack Live generator: 1 Hz Tel Aviv telemetry -> Event Hubs (Kafka). Built by stream-images.yml.
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# fleet_roster.json is exported by CI from generator/ridenest_gen.py (same TLV vehicle ids as the batch fleet)
COPY hf_gen.py fleet_roster.json ./
USER 10001
ENTRYPOINT ["python", "-u", "hf_gen.py"]
