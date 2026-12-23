{{/* Expand the name of the chart. */}}
{{- define "opsknight.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/* Create a default fully qualified app name. */}}
{{- define "opsknight.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "opsknight.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "opsknight.labels" -}}
helm.sh/chart: {{ include "opsknight.chart" . }}
{{ include "opsknight.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "opsknight.selectorLabels" -}}
app.kubernetes.io/name: {{ include "opsknight.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "opsknight.roleSelectorLabels" -}}
{{ include "opsknight.selectorLabels" .root }}
app.kubernetes.io/component: {{ .role }}
{{- end }}

{{- define "opsknight.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "opsknight.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/* Resolve an immutable digest when supplied, otherwise use tag/appVersion. */}}
{{- define "opsknight.image" -}}
{{- if .Values.image.digest -}}
{{- printf "%s@%s" .Values.image.repository (.Values.image.digest | trimPrefix "@") -}}
{{- else -}}
{{- printf "%s:%s" .Values.image.repository (.Values.image.tag | default .Chart.AppVersion) -}}
{{- end -}}
{{- end }}

{{- define "opsknight.pgbouncer.image" -}}
{{- if .Values.pgbouncer.image.digest -}}
{{- printf "%s@%s" .Values.pgbouncer.image.repository (.Values.pgbouncer.image.digest | trimPrefix "@") -}}
{{- else -}}
{{- printf "%s:%s" .Values.pgbouncer.image.repository .Values.pgbouncer.image.tag -}}
{{- end -}}
{{- end }}

{{- define "opsknight.agent.image" -}}
{{- if .Values.agent.image.digest -}}
{{- printf "%s@%s" .Values.agent.image.repository (.Values.agent.image.digest | trimPrefix "@") -}}
{{- else -}}
{{- printf "%s:%s" .Values.agent.image.repository (required "Set agent.image.digest or an explicitly tested agent.image.tag" .Values.agent.image.tag) -}}
{{- end -}}
{{- end }}

{{- define "opsknight.agent.serviceAccountName" -}}
{{- if .Values.agent.serviceAccount.create -}}
{{- default (printf "%s-agent" (include "opsknight.fullname" .)) .Values.agent.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.agent.serviceAccount.name -}}
{{- end -}}
{{- end }}

{{/* Use an externally managed Secret when configured. */}}
{{- define "opsknight.secretName" -}}
{{- default (printf "%s-secrets" (include "opsknight.fullname" .)) .Values.secrets.existingSecret | trunc 63 | trimSuffix "-" -}}
{{- end }}

{{- define "opsknight.postgresql.fullname" -}}
{{- printf "%s-postgresql" (include "opsknight.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "opsknight.postgresql.serviceName" -}}
{{- printf "%s-postgresql" (include "opsknight.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "opsknight.pgbouncer.fullname" -}}
{{- printf "%s-pgbouncer" (include "opsknight.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "opsknight.pgbouncer.authSecretName" -}}
{{- default (printf "%s-auth" (include "opsknight.pgbouncer.fullname" .)) .Values.pgbouncer.existingAuthSecret | trunc 63 | trimSuffix "-" -}}
{{- end }}

{{- define "opsknight.directHost" -}}
{{- if .Values.postgresql.enabled -}}
{{- include "opsknight.postgresql.serviceName" . -}}
{{- else -}}
{{- required "postgresql.host is required when postgresql.enabled=false" .Values.postgresql.host -}}
{{- end -}}
{{- end }}

{{- define "opsknight.runtimeDatabaseUsername" -}}
{{- if and .Values.postgresql.enabled .Values.postgresql.runtimeUser.enabled -}}
{{- .Values.postgresql.runtimeUser.username -}}
{{- else -}}
{{- .Values.postgresql.username -}}
{{- end -}}
{{- end }}

{{- define "opsknight.runtimeDatabasePassword" -}}
{{- if and .Values.postgresql.enabled .Values.postgresql.runtimeUser.enabled -}}
{{- .Values.postgresql.runtimeUser.password -}}
{{- else -}}
{{- .Values.postgresql.password -}}
{{- end -}}
{{- end }}

{{- define "opsknight.webDatabaseUrl" -}}
{{- if .Values.pgbouncer.enabled -}}
{{- printf "postgresql://%s:%s@%s:%d/%s?schema=public" ((include "opsknight.runtimeDatabaseUsername" .) | urlquery) ((include "opsknight.runtimeDatabasePassword" .) | urlquery) (include "opsknight.pgbouncer.fullname" .) (int .Values.pgbouncer.port) .Values.postgresql.database -}}
{{- if .Values.pgbouncer.prismaCompatibilityMode -}}&pgbouncer=true{{- end -}}
{{- else -}}
{{- include "opsknight.runtimeDatabaseUrl" . -}}
{{- end -}}
{{- end }}

{{- define "opsknight.runtimeDatabaseUrl" -}}
{{- if .Values.database.url }}
{{- .Values.database.url }}
{{- else if and .Values.postgresql.enabled .Values.postgresql.runtimeUser.enabled }}
{{- $connLimit := default 40 .Values.postgresql.connectionLimit }}
{{- $poolTimeout := default 30 .Values.postgresql.poolTimeout }}
{{- $host := include "opsknight.postgresql.serviceName" . }}
{{- printf "postgresql://%s:%s@%s:%s/%s?schema=public&connection_limit=%d&pool_timeout=%d" (.Values.postgresql.runtimeUser.username | urlquery) (.Values.postgresql.runtimeUser.password | urlquery) $host .Values.postgresql.port .Values.postgresql.database (int $connLimit) (int $poolTimeout) }}
{{- else }}
{{- include "opsknight.databaseUrl" . }}
{{- end }}
{{- end }}

{{/*
Database URL. A complete database.url takes precedence so managed PostgreSQL,
TLS options, PgBouncer, and URI-encoded credentials can be supplied safely.
*/}}
{{- define "opsknight.databaseUrl" -}}
{{- if .Values.database.url }}
{{- .Values.database.url }}
{{- else }}
{{- $connLimit := default 40 .Values.postgresql.connectionLimit }}
{{- $poolTimeout := default 30 .Values.postgresql.poolTimeout }}
{{- $host := .Values.postgresql.host }}
{{- if .Values.postgresql.enabled }}
{{- $host = include "opsknight.postgresql.serviceName" . }}
{{- end }}
{{- $tlsQuery := "" }}
{{- if and (not .Values.postgresql.enabled) .Values.postgresql.tls.enabled }}
{{- $tlsQuery = "&sslmode=verify-full&sslrootcert=/etc/opsknight-db-tls/ca.crt" }}
{{- end }}
{{- printf "postgresql://%s:%s@%s:%s/%s?schema=public&connection_limit=%d&pool_timeout=%d%s" (.Values.postgresql.username | urlquery) (.Values.postgresql.password | urlquery) $host .Values.postgresql.port .Values.postgresql.database (int $connLimit) (int $poolTimeout) $tlsQuery }}
{{- end }}
{{- end }}

{{/* CSI lifecycle and Secret ownership belong to the cluster/operator. */}}
{{- define "opsknight.csi.mount" -}}
{{- if .Values.externalSecrets.csi.enabled }}
- name: external-secrets
  mountPath: {{ .Values.externalSecrets.csi.mountPath | quote }}
  readOnly: true
{{- end }}
{{- end }}

{{- define "opsknight.csi.volume" -}}
{{- if .Values.externalSecrets.csi.enabled }}
- name: external-secrets
  csi:
    driver: secrets-store.csi.k8s.io
    readOnly: true
    volumeAttributes:
      secretProviderClass: {{ required "externalSecrets.csi.secretProviderClass is required" .Values.externalSecrets.csi.secretProviderClass | quote }}
{{- end }}
{{- end }}
