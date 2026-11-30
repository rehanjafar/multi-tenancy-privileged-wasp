import {prisma,HttpError} from "wasp/server";
import {z} from "zod";
type Context={user?:{id:string}|null};
function actor(ctx:Context){if(!ctx.user)throw new HttpError(401);return ctx.user.id}
export function listTasks(_:void,ctx:Context){return prisma.task.findMany({where:{authorId:actor(ctx)},orderBy:{title:"asc"}})}
export function addTask(input:{title:string},ctx:Context){return prisma.task.create({data:{title:z.string().trim().min(1).max(160).parse(input.title),authorId:actor(ctx)}})}
export async function setDone(input:{id:string;done:boolean},ctx:Context){const {id,done}=z.object({id:z.uuid(),done:z.boolean()}).parse(input);const changed=await prisma.task.updateMany({where:{id,authorId:actor(ctx)},data:{done}});if(!changed.count)throw new HttpError(404)}
