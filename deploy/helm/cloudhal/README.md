# Cloudhal Helm chart

The chart runs Cloudhal's self-host image on Kubernetes as one installation ([RFC-0047](../../../docs/rfcs/0047-self-host-on-workerd.md)). Each instance runs the release bundle's site and admin Workers on workerd, and the installation's state lives in an S3 store: SeaweedFS in the release by default, or an external store. The [self-host guide](../../../docs/guides/self-host.md) explains the image, the store and the cluster.

```bash
helm install cloudhal oci://ghcr.io/cloudhal-dev/charts/cloudhal --version 0.11.0 \
  --set replicaCount=3 \
  --set baseUrl=https://studio.example.com \
  --set ingress.enabled=true --set ingress.className=nginx \
  --set ingress.studioHost=studio.example.com --set ingress.siteHost=www.example.com
```

From a checkout, use the chart's folder instead: `helm install cloudhal deploy/helm/cloudhal …`.

## What it creates

- **A StatefulSet of `replicaCount` instances.**
  - Each pod advertises `<pod>.<release>-peers` on the cluster port (7000), through a headless Service that resolves before the pods are ready.
  - Probes: `startupProbe` and `livenessProbe` on `/api/health`, `readinessProbe` on `/ready` on the cluster port.
  - Each pod gets a 1 Gi volume for its working copies of the Durable Objects (`persistence`).
  - Pods run non-root with a read-only root filesystem, no capabilities and the `RuntimeDefault` seccomp profile.
- **A Service:** `studio` on 8787 (Studio, the API, `/mcp`) and `site` on 8788. An Ingress or Gateway API `HTTPRoute`s for both hosts can sit in front of it.
- **A Secret, `<release>-cloudhal`:** the site id, the cluster key, the Workers' secrets and the store keys.
  - Generated on install and read back on every upgrade.
  - Kept when the release is deleted (`helm.sh/resource-policy: keep`).
  - To bring your own, set `secrets.existingSecret`. The keys are those of `cloudhal selfhost secrets`.
- **A NetworkPolicy** that admits port 7000 from the release's own pods only. That port grants full control and its traffic is not encrypted.
- **A PodDisruptionBudget** (`maxUnavailable: 1`) when there is more than one instance.
- **SeaweedFS** (`store.enabled`): one pod with a 10 Gi volume. Each Cloudhal pod creates the bucket at start if it is missing.

## The first Owner

```bash
kubectl logs cloudhal-0 -c cloudhal | grep setup
```

```bash
kubectl get secret cloudhal -o jsonpath='{.data.CLOUDHAL_SETUP_TOKEN}' | base64 -d
```

Open the logged link with the token in place of `<CLOUDHAL_SETUP_TOKEN>`. Without an Ingress:

```bash
kubectl port-forward svc/cloudhal 8787:8787 8788:8788
```

## An external store

```bash
helm install cloudhal deploy/helm/cloudhal --set store.enabled=false \
  --set external.endpoint=https://s3.eu-central-1.amazonaws.com --set external.region=eu-central-1 \
  --set bucket=my-cloudhal --set secrets.existingSecret=cloudhal-secrets
```

The store must enforce conditional writes. That covers AWS S3, GCS's XML API, R2 and RustFS, but not MinIO's archived community edition or Garage. Give the bucket a lifecycle rule that aborts incomplete multipart uploads.

## Mail

Invites and password resets go by email once the chart knows an SMTP server. Keep its URL in a Secret of your own, then name it and the sender address:

```bash
kubectl create secret generic cloudhal-smtp --from-literal=CLOUDHAL_SMTP_URL='smtp://user:password@smtp.example.com:587'
```

```bash
helm upgrade cloudhal deploy/helm/cloudhal --reuse-values \
  --set mail.smtpUrlSecret.name=cloudhal-smtp --set mail.from=cloudhal@example.com
```

- `smtp://` means STARTTLS, and a server that does not offer it is refused. `smtps://` means TLS from the first byte. There is no unencrypted mode.
- For a relay whose certificate no browser trusts, put its CA in a ConfigMap and set `mail.caConfigMap.name` (key `ca.pem` by default).
- The pods connect to the server themselves. Under an egress NetworkPolicy of your own, allow its port.

## Screenshots for agents

`render_page` needs a browser. `--set chrome.enabled=true` runs a headless Chrome in the release:
- a Deployment and a Service, with no Ingress;
- a NetworkPolicy that admits only the release's instances to its DevTools port.

The instances open in it only a page's signed preview link, at `http://<release>:8788` (`chrome.renderOrigin`). `chrome.url` names a browser of your own instead.

## Traces and metrics

- **Traces:** `otel.endpoint` points at an OTLP/HTTP collector, and `otel.headersSecret` takes a backend's headers from a Secret. Each export carries `x-cloudhal-instance` (the pod's peer name) and `x-cloudhal-version`, for the collector to turn into resource attributes.
- **Metrics:** `metrics.enabled=true` adds `CLOUDHAL_METRICS_TOKEN` to the generated Secret. Each pod then answers `GET /api/metrics` (Prometheus text) on port 8787 for that bearer token.
  - Scrape the pods, not the Service: the numbers are per instance.
  - With `secrets.existingSecret`, add the key yourself.

## Upgrades

```bash
helm upgrade cloudhal deploy/helm/cloudhal --reuse-values --set image.tag=0.11.1
```

Pods are replaced one at a time. A stopping pod hands its objects to the others within 8 s (`terminationGracePeriodSeconds: 30`), and readiness keeps traffic away from a pod until it has joined.
