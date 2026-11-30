import {action, app, page, query, route} from "@wasp.sh/spec";
import {Tasks, Login, Signup, Verify, Reset} from "./src/pages" with {type:"ref"};
import {signupFields} from "./src/signup" with {type:"ref"};
import {getVerificationEmailContent,getPasswordResetEmailContent} from "./src/emails" with {type:"ref"};
import {listTasks,addTask,setDone} from "./src/tasks" with {type:"ref"};

export default app({
  name:"Fieldnotes",title:"Fieldnotes task tracker",wasp:{version:"^0.26.1"},
  auth:{userEntity:"User",onAuthFailedRedirectTo:"/login",onAuthSucceededRedirectTo:"/",
    methods:{email:{userSignupFields:signupFields,fromField:{name:"Fieldnotes",email:"tasks@example.org"},
      emailVerification:{clientRoute:"VerifyRoute",getEmailContentFn:getVerificationEmailContent},
      passwordReset:{clientRoute:"ResetRoute",getEmailContentFn:getPasswordResetEmailContent}}}},
  emailSender:{provider:process.env.WORKSPACE_EMAIL_PROVIDER==="SendGrid"?"SendGrid":"Dummy",defaultFrom:{name:"Fieldnotes",email:process.env.WORKSPACE_FROM_EMAIL||"tasks@example.org"}},
  spec:[route("TasksRoute","/",page(Tasks,{authRequired:true})),route("LoginRoute","/login",page(Login)),
    route("SignupRoute","/signup",page(Signup)),route("VerifyRoute","/verify",page(Verify)),route("ResetRoute","/reset",page(Reset)),
    query(listTasks,{entities:["Task"]}),action(addTask,{entities:["Task"]}),action(setDone,{entities:["Task"]})]
});
