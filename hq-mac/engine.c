// Disposable JavaScriptCore context. No browser, Node, native callbacks or host objects.
// stdin carries the test harness. The caller grades results in another process.
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/resource.h>
#ifdef __APPLE__
#include <JavaScriptCore/JavaScript.h>
#else
// Minimal Linux test declarations for the same public C ABI.
typedef void *JSGlobalContextRef,*JSStringRef,*JSValueRef;
extern JSGlobalContextRef JSGlobalContextCreate(void *);
extern JSStringRef JSStringCreateWithUTF8CString(const char *);
extern JSValueRef JSEvaluateScript(JSGlobalContextRef,JSStringRef,void*,void*,int,JSValueRef*);
extern JSStringRef JSValueToStringCopy(JSGlobalContextRef,JSValueRef,JSValueRef*);
extern size_t JSStringGetMaximumUTF8CStringSize(JSStringRef);
extern size_t JSStringGetUTF8CString(JSStringRef,char *,size_t);
#endif
int main(int argc, char **argv) {
  struct rlimit cpu={argc==2?15:6,argc==2?15:6};
  if(setrlimit(RLIMIT_CPU,&cpu))return 10;
  alarm(argc==2?25:10);
  const size_t limit=2*1024*1024;
  char *src=calloc(limit+1,1);
  if(!src)return 11;
  size_t len=fread(src,1,limit,stdin);
  if(!len||len>=limit||ferror(stdin))return 12;
  JSGlobalContextRef ctx=JSGlobalContextCreate(NULL);
  JSValueRef error=NULL;
  JSValueRef result=JSEvaluateScript(ctx,JSStringCreateWithUTF8CString(src),NULL,NULL,1,&error);
  if(error||!result)return 13;
  // Promise microtasks run at the end of the outermost evaluation.
  if(argc==2) {
    result=JSEvaluateScript(ctx,JSStringCreateWithUTF8CString("globalThis.hqOutput"),NULL,NULL,1,&error);
    if(error||!result)return 16;
  }
  JSStringRef value=JSValueToStringCopy(ctx,result,&error);
  if(error||!value)return 14;
  size_t cap=JSStringGetMaximumUTF8CStringSize(value);
  if(cap>24*1024*1024)return 15;
  char *buf=malloc(cap);
  if(!buf||!JSStringGetUTF8CString(value,buf,cap))return 16;
  puts(buf);
  return 0;
}
