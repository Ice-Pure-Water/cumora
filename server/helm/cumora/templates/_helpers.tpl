{{- define "cumora-server.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "cumora-server.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "cumora-server.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
app.kubernetes.io/name: {{ include "cumora-server.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "cumora-server.selectorLabels" -}}
app.kubernetes.io/name: {{ include "cumora-server.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "cumora-server.env" -}}
- name: NODE_ENV
  value: production
- name: HOST
  value: 0.0.0.0
- name: PORT
  value: "5181"
- name: DATABASE_URL
  valueFrom:
    secretKeyRef:
      name: {{ required "existingSecret must name a pre-created Kubernetes Secret" .Values.existingSecret }}
      key: {{ .Values.secretKeys.databaseUrl }}
- name: REDIS_URL
  valueFrom:
    secretKeyRef:
      name: {{ required "existingSecret must name a pre-created Kubernetes Secret" .Values.existingSecret }}
      key: {{ .Values.secretKeys.redisUrl }}
- name: AGENT_RUNTIME_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ required "existingSecret must name a pre-created Kubernetes Secret" .Values.existingSecret }}
      key: {{ .Values.secretKeys.runtimeSecret }}
- name: CUMORA_ADMIN_EMAILS
  valueFrom:
    secretKeyRef:
      name: {{ required "existingSecret must name a pre-created Kubernetes Secret" .Values.existingSecret }}
      key: {{ .Values.secretKeys.adminEmails }}
- name: CUMORA_SELF_HOSTED
  value: "1"
- name: CUMORA_SERVER_NAME
  value: {{ .Values.env.serverName | quote }}
- name: CUMORA_AUTH_DONE_URL
  value: {{ printf "%s/" (trimSuffix "/" .Values.env.publicUrl) | quote }}
- name: CUMORA_INVITE_BASE_URL
  value: {{ printf "%s/" (trimSuffix "/" .Values.env.publicUrl) | quote }}
- name: PUBLIC_HOST
  value: {{ default .Values.env.publicUrl .Values.env.publicHost | quote }}
- name: CUMORA_CORS_ORIGINS
  value: {{ .Values.env.corsOrigins | quote }}
- name: CUMORA_UPLOAD_DIR
  value: /data/uploads
- name: CUMORA_DISABLE_DAEMON_VERSION_CHECK
  value: {{ .Values.env.disableDaemonVersionCheck | quote }}
- name: WORKSPACE_RUNTIME_CLEANUP_ENABLED
  value: {{ .Values.env.workspaceRuntimeCleanupEnabled | quote }}
{{- end -}}
