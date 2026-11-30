function upscaleServiceError(body){
 if(!String(body).includes('PUBLIC_ERROR_UNUSUAL_ACTIVITY'))return null;
 const error=Error('Flow từ chối tải 1080p vì phát hiện hoạt động bất thường (PUBLIC_ERROR_UNUSUAL_ACTIVITY). Hãy mở Flow trên đúng profile để kiểm tra yêu cầu tài khoản rồi thử lại; các video đã tạo được giữ nguyên.');
 error.code='FLOW_UNUSUAL_ACTIVITY';return error;
}
module.exports={upscaleServiceError};
