const{test}=require('node:test'),assert=require('node:assert/strict');
const{upscaleServiceError}=require('../src/flow-service-errors.cjs');
test('surfaces the service refusal inside a successful HTTP batched response',()=>{
 const body=')]}\'\n193\n[["wrb.fr","p0UkFb",null,null,null,[7,null,[["type.googleapis.com/google.rpc.ErrorInfo",["PUBLIC_ERROR_UNUSUAL_ACTIVITY"]]]]]]';
 const error=upscaleServiceError(body);assert.equal(error.code,'FLOW_UNUSUAL_ACTIVITY');assert.match(error.message,/PUBLIC_ERROR_UNUSUAL_ACTIVITY/);assert.equal(upscaleServiceError('[["wrb.fr","completed"]]'),null);
});
