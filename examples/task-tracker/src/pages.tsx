import {LoginForm,SignupForm,VerifyEmailForm,ResetPasswordForm} from "wasp/client/auth";
import {useQuery,listTasks,addTask,setDone} from "wasp/client/operations";
import {Link} from "react-router";
export function Login(){return <main><h1>Sign in</h1><LoginForm/><Link to="/signup">Create account</Link></main>}
export function Signup(){return <main><h1>Create account</h1><SignupForm/><Link to="/login">Sign in</Link></main>}
export function Verify(){return <main><VerifyEmailForm/><Link to="/login">Sign in</Link></main>}
export function Reset(){return <main><ResetPasswordForm/><Link to="/login">Sign in</Link></main>}
export function Tasks(){
 const {data}=useQuery(listTasks);
 return <main><h1>Fieldnotes</h1><form onSubmit={e=>{e.preventDefault();void addTask({title:String(new FormData(e.currentTarget).get("title"))})}}>
 <input name="title" required maxLength={160} aria-label="Task title"/><button>Add task</button></form>
 {data?.map(t=><label key={t.id}><input type="checkbox" checked={t.done} onChange={e=>void setDone({id:t.id,done:e.target.checked})}/>{t.title}</label>)}</main>
}
