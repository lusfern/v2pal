#pragma once
typedef struct V2EchSession V2EchSession;
typedef struct V2EchTask V2EchTask;
V2EchSession *v2ech_open(void);
void v2ech_close(V2EchSession *session);
V2EchTask *v2ech_task(void);
void v2ech_cancel(V2EchTask *task);
void v2ech_release(V2EchTask *task);
char *v2ech_run(V2EchSession *session, V2EchTask *task, const char *json);
void v2ech_free(char *json);
